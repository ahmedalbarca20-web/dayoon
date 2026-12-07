import { createAdminClient, sendJson } from "../lib/whatsapp.js";

const pageSize = 500;
const defaultMessage =
  "مرحباً {name}، نذكّرك بأن موعد استحقاق الدين بتاريخ {expiry}. مبلغ الدين: {amount}، والرصيد المتبقي: {balance}.";

function getTransactionType(transaction) {
  return String(transaction.transaction_type || transaction.type || "").toLowerCase();
}

function dateOnly(date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return dateOnly(result);
}

function formatAmount(amount) {
  return Math.abs(Number(amount) || 0).toLocaleString("ar-EG");
}

function formatDate(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date || "";
  return new Intl.DateTimeFormat("ar", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function normalizePhone(phone) {
  let normalized = String(phone || "").replace(/\D/g, "");
  if (normalized.startsWith("00")) normalized = normalized.slice(2);
  if (normalized.startsWith("0") || normalized.length < 8 || normalized.length > 15) {
    return null;
  }
  return normalized;
}

function renderMessage(template, person, transaction, balance) {
  return template.replace(/\{(name|expiry|amount|balance)\}/g, (_, field) => {
    if (field === "name") return person.name || "";
    if (field === "expiry") return formatDate(transaction.expires_on);
    if (field === "amount") return formatAmount(transaction.amount);
    return formatAmount(balance);
  });
}

async function calculateBalance(adminClient, officeId, personId) {
  const totals = { debt: 0, payments: 0 };

  for (let from = 0; ; from += pageSize) {
    const { data: transactions, error } = await adminClient
      .from("transactions")
      .select("id, type, transaction_type, amount")
      .eq("office_id", officeId)
      .eq("person_id", personId)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;

    for (const transaction of transactions || []) {
      const amount = Math.abs(Number(transaction.amount) || 0);
      const type = getTransactionType(transaction);
      if (type === "debt") totals.debt += amount;
      if (type === "payment") totals.payments += amount;
    }
    if ((transactions || []).length < pageSize) break;
  }

  return Math.max(0, totals.debt - totals.payments);
}

function throwHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

async function getRequestContext(request) {
  const tokenMatch = /^Bearer\s+(.+)$/i.exec(request.headers.authorization || "");
  if (!tokenMatch) throwHttpError(401, "الجلسة غير موجودة");

  const adminClient = createAdminClient();
  const { data: userData, error: userError } = await adminClient.auth.getUser(tokenMatch[1]);
  if (userError || !userData?.user) throwHttpError(401, "الجلسة غير صالحة");

  const { data: office, error: officeError } = await adminClient
    .from("offices")
    .select("id, whatsapp_reminder_message")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (officeError) throw officeError;
  if (!office) throwHttpError(403, "لا يوجد مكتب مرتبط بهذا الحساب");

  return { adminClient, office };
}

async function getDueReminders(adminClient, officeId) {
  const today = dateOnly(new Date());
  const endDate = addDays(today, 3);
  const debts = [];

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await adminClient
      .from("transactions")
      .select("id, office_id, person_id, type, transaction_type, amount, transaction_date, expires_on")
      .eq("office_id", officeId)
      .or("type.eq.debt,transaction_type.eq.debt")
      .not("expires_on", "is", null)
      .gte("expires_on", today)
      .lte("expires_on", endDate)
      .order("expires_on", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;

    debts.push(...(data || []));
    if ((data || []).length < pageSize) break;
  }

  if (debts.length === 0) return [];

  const personIds = [...new Set(debts.map((debt) => String(debt.person_id)))];
  const peopleById = new Map();
  const balancesByPerson = new Map();
  for (let index = 0; index < personIds.length; index += pageSize) {
    const idBatch = personIds.slice(index, index + pageSize);
    const { data, error } = await adminClient
      .from("people")
      .select("id, name, phone")
      .eq("office_id", officeId)
      .in("id", idBatch);
    if (error) throw error;
    for (const person of data || []) peopleById.set(String(person.id), person);

    for (let from = 0; ; from += pageSize) {
      const { data: transactions, error: transactionsError } = await adminClient
        .from("transactions")
        .select("id, person_id, type, transaction_type, amount")
        .eq("office_id", officeId)
        .in("person_id", idBatch)
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (transactionsError) throw transactionsError;

      for (const transaction of transactions || []) {
        const personId = String(transaction.person_id);
        const totals = balancesByPerson.get(personId) || { debt: 0, payments: 0 };
        const amount = Math.abs(Number(transaction.amount) || 0);
        const type = getTransactionType(transaction);
        if (type === "debt") totals.debt += amount;
        if (type === "payment") totals.payments += amount;
        balancesByPerson.set(personId, totals);
      }
      if ((transactions || []).length < pageSize) break;
    }
  }

  const reminders = [];
  for (const debt of debts) {
    if (getTransactionType(debt) !== "debt") continue;
    const person = peopleById.get(String(debt.person_id));
    if (!person) continue;

    const totals = balancesByPerson.get(String(person.id)) || { debt: 0, payments: 0 };
    const balance = Math.max(0, totals.debt - totals.payments);
    if (balance <= 0) continue;

    reminders.push({
      transactionId: debt.id,
      personId: person.id,
      personName: person.name,
      phone: person.phone,
      amount: debt.amount,
      expiry: debt.expires_on,
      balance,
    });
  }

  const eventKeys = reminders.map((reminder) => `reminder:${reminder.transactionId}`);
  const eventsByKey = new Map();
  for (let index = 0; index < eventKeys.length; index += pageSize) {
    const { data, error } = await adminClient
      .from("whatsapp_notification_events")
      .select("event_key, status")
      .in("event_key", eventKeys.slice(index, index + pageSize));
    if (error) throw error;
    for (const event of data || []) eventsByKey.set(event.event_key, event.status);
  }

  return reminders.map((reminder) => ({
    ...reminder,
    status: eventsByKey.get(`reminder:${reminder.transactionId}`) || null,
  }));
}

async function getReminderDetails(adminClient, office, transactionId) {
  if (!transactionId) throwHttpError(400, "رقم حركة الدين مطلوب");

  const { data: transaction, error: transactionError } = await adminClient
    .from("transactions")
    .select("id, office_id, person_id, type, transaction_type, amount, transaction_date, expires_on")
    .eq("id", transactionId)
    .eq("office_id", office.id)
    .maybeSingle();
  if (transactionError) throw transactionError;
  if (!transaction || getTransactionType(transaction) !== "debt") {
    throwHttpError(404, "حركة الدين غير موجودة");
  }

  const today = dateOnly(new Date());
  if (!transaction.expires_on || transaction.expires_on < today || transaction.expires_on > addDays(today, 3)) {
    throwHttpError(400, "هذا الدين ليس مستحقاً خلال الأيام الثلاثة القادمة");
  }

  const { data: person, error: personError } = await adminClient
    .from("people")
    .select("id, name, phone")
    .eq("id", transaction.person_id)
    .eq("office_id", office.id)
    .maybeSingle();
  if (personError) throw personError;
  if (!person) throwHttpError(404, "الشخص المرتبط بالدين غير موجود");

  const balance = await calculateBalance(adminClient, office.id, person.id);
  if (balance <= 0) throwHttpError(400, "هذا الحساب مسدد بالكامل");

  return { transaction, person, balance };
}

async function getExistingEvent(adminClient, eventKey) {
  const { data, error } = await adminClient
    .from("whatsapp_notification_events")
    .select("id, status")
    .eq("event_key", eventKey)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function openReminder(adminClient, office, transactionId) {
  const { transaction, person, balance } = await getReminderDetails(
    adminClient,
    office,
    transactionId
  );
  const phone = normalizePhone(person.phone);
  if (!phone) {
    throwHttpError(400, "أضف رقم العميل مع رمز الدولة قبل فتح رسالة واتساب");
  }

  const template = office.whatsapp_reminder_message || defaultMessage;
  const message = renderMessage(template, person, transaction, balance);
  const eventKey = `reminder:${transaction.id}`;
  let event = await getExistingEvent(adminClient, eventKey);

  if (event?.status === "sent") return { alreadySent: true };
  if (event && event.status !== "opened") {
    throwHttpError(409, "لهذا الدين محاولة إشعار سابقة؛ راجع سجل واتساب قبل الإعادة");
  }

  if (!event) {
    const { data, error } = await adminClient
      .from("whatsapp_notification_events")
      .insert({
        event_key: eventKey,
        event_type: "reminder",
        transaction_id: String(transaction.id),
        person_id: String(person.id),
        status: "opened",
      })
      .select("id, status")
      .single();

    if (error?.code === "23505") {
      event = await getExistingEvent(adminClient, eventKey);
      if (event?.status === "sent") return { alreadySent: true };
      if (event?.status !== "opened") {
        throwHttpError(409, "لهذا الدين محاولة إشعار سابقة؛ راجع سجل واتساب قبل الإعادة");
      }
    } else if (error) {
      throw error;
    } else {
      event = data;
    }
  }

  return {
    opened: true,
    url: `https://wa.me/${phone}?text=${encodeURIComponent(message)}`,
  };
}

async function confirmReminder(adminClient, office, transactionId) {
  if (!transactionId) throwHttpError(400, "رقم حركة الدين مطلوب");
  const { data: transaction, error: transactionError } = await adminClient
    .from("transactions")
    .select("id, office_id, person_id, type, transaction_type")
    .eq("id", transactionId)
    .eq("office_id", office.id)
    .maybeSingle();
  if (transactionError) throw transactionError;
  if (!transaction || getTransactionType(transaction) !== "debt") {
    throwHttpError(404, "حركة الدين غير موجودة");
  }

  const { data: person, error: personError } = await adminClient
    .from("people")
    .select("id")
    .eq("id", transaction.person_id)
    .eq("office_id", office.id)
    .maybeSingle();
  if (personError) throw personError;
  if (!person) throwHttpError(404, "الشخص المرتبط بالدين غير موجود");

  const eventKey = `reminder:${transaction.id}`;
  const event = await getExistingEvent(adminClient, eventKey);

  if (event?.status === "sent") return { sent: true, alreadySent: true };
  if (!event || event.status !== "opened") {
    throwHttpError(409, "افتح رسالة واتساب أولاً قبل تأكيد الإرسال");
  }

  const { error } = await adminClient
    .from("whatsapp_notification_events")
    .update({
      status: "sent",
      sent_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", event.id)
    .eq("person_id", String(person.id))
    .eq("status", "opened");
  if (error) throw error;

  return { sent: true };
}

export default async function handler(request, response) {
  if (!["GET", "POST"].includes(request.method)) {
    return sendJson(response, 405, { error: "Method not allowed" });
  }

  try {
    const { adminClient, office } = await getRequestContext(request);
    if (request.method === "GET") {
      const reminders = await getDueReminders(adminClient, office.id);
      return sendJson(response, 200, { reminders });
    }

    const { action, transactionId } = request.body || {};
    if (action === "open") {
      const result = await openReminder(adminClient, office, transactionId);
      return sendJson(response, 200, result);
    }
    if (action === "confirm") {
      const result = await confirmReminder(adminClient, office, transactionId);
      return sendJson(response, 200, result);
    }

    return sendJson(response, 400, { error: "نوع العملية غير صالح" });
  } catch (error) {
    console.error("Manual WhatsApp reminder error:", error);
    return sendJson(response, error.status || 500, {
      error: error?.message || "تعذر تحميل التذكيرات",
    });
  }
}
