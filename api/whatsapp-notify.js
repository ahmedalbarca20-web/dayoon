import { createAdminClient, sendJson, sendWhatsAppEvent } from "../lib/whatsapp.js";

function getTransactionType(transaction) {
  return String(transaction.transaction_type || transaction.type || "").toLowerCase();
}

export default async function handler(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { error: "Method not allowed" });
  }

  const accessToken = request.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (!accessToken) return sendJson(response, 401, { error: "الجلسة غير موجودة" });

  try {
    const adminClient = createAdminClient();
    const { data: userData, error: userError } = await adminClient.auth.getUser(accessToken);
    if (userError || !userData?.user) {
      return sendJson(response, 401, { error: "الجلسة غير صالحة" });
    }

    const { data: office, error: officeError } = await adminClient
      .from("offices")
      .select("id")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (officeError) throw officeError;
    if (!office) return sendJson(response, 403, { error: "لا يوجد مكتب مرتبط بهذا الحساب" });

    const transactionId = request.body?.transactionId;
    const eventType = request.body?.eventType;
    if (!transactionId || !["activation", "payment"].includes(eventType)) {
      return sendJson(response, 400, { error: "بيانات الإشعار غير صالحة" });
    }

    const { data: transaction, error: transactionError } = await adminClient
      .from("transactions")
      .select("id, office_id, person_id, type, transaction_type, amount, transaction_date, expires_on")
      .eq("id", transactionId)
      .eq("office_id", office.id)
      .maybeSingle();
    if (transactionError) throw transactionError;
    if (!transaction) return sendJson(response, 404, { error: "الحركة غير موجودة" });

    const expectedType = eventType === "activation" ? "debt" : "payment";
    if (getTransactionType(transaction) !== expectedType) {
      return sendJson(response, 400, { error: "نوع الحركة لا يطابق نوع الإشعار" });
    }

    const { data: person, error: personError } = await adminClient
      .from("people")
      .select("id, name, phone")
      .eq("id", transaction.person_id)
      .eq("office_id", office.id)
      .maybeSingle();
    if (personError) throw personError;
    if (!person) return sendJson(response, 404, { error: "الشخص المرتبط بالحركة غير موجود" });

    let remainingBalance = 0;
    if (eventType === "payment") {
      const totals = { debt: 0, payments: 0 };
      const pageSize = 500;
      for (let from = 0; ; from += pageSize) {
        const { data: transactions, error: balanceError } = await adminClient
          .from("transactions")
          .select("id, type, transaction_type, amount")
          .eq("person_id", person.id)
          .eq("office_id", office.id)
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (balanceError) throw balanceError;

        for (const item of transactions || []) {
          const type = getTransactionType(item);
          const amount = Math.abs(Number(item.amount) || 0);
          if (type === "debt") totals.debt += amount;
          if (type === "payment") totals.payments += amount;
        }
        if ((transactions || []).length < pageSize) break;
      }
      remainingBalance = Math.max(0, totals.debt - totals.payments);
    }

    const result = await sendWhatsAppEvent(adminClient, {
      eventType,
      transaction,
      person,
      remainingBalance,
    });
    return sendJson(response, result.error ? 502 : 200, result);
  } catch (error) {
    console.error("WhatsApp notification error:", error);
    return sendJson(response, 500, { error: error?.message || "تعذر إرسال إشعار WhatsApp" });
  }
}
