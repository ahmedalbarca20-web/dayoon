import { createClient } from "@supabase/supabase-js";

const eventTemplates = {
  activation: "WHATSAPP_ACTIVATION_TEMPLATE",
  payment: "WHATSAPP_PAYMENT_TEMPLATE",
};

export function createAdminClient() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("إعداد اتصال Supabase الخلفي غير مكتمل");
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getWhatsAppConfig(eventType) {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const apiVersion = process.env.WHATSAPP_API_VERSION;
  const templateName = process.env[eventTemplates[eventType]];
  const language = process.env.WHATSAPP_TEMPLATE_LANGUAGE || "ar";

  if (!phoneNumberId || !accessToken || !apiVersion || !templateName) {
    throw new Error("إعدادات WhatsApp أو قالب الرسالة غير مكتملة");
  }
  if (!/^v\d+\.\d+$/.test(apiVersion)) {
    throw new Error("قيمة WHATSAPP_API_VERSION غير صحيحة");
  }

  return { phoneNumberId, accessToken, apiVersion, templateName, language };
}

function normalizePhone(phone) {
  let normalized = String(phone || "").replace(/\D/g, "");
  if (normalized.startsWith("00")) normalized = normalized.slice(2);
  if (normalized.length < 8 || normalized.length > 15) return null;
  return normalized;
}

function formatAmount(amount) {
  return Math.abs(Number(amount) || 0).toLocaleString("ar-EG");
}

function formatDate(date) {
  if (!date) return "غير محدد";
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return "غير محدد";
  return new Intl.DateTimeFormat("ar", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function templateParameters(eventType, person, transaction, remainingBalance) {
  const name = person.name || "عميلنا";

  if (eventType === "activation") {
    return [
      name,
      formatDate(transaction.transaction_date),
      formatAmount(transaction.amount),
      formatDate(transaction.expires_on),
    ];
  }
  return [
    name,
    formatAmount(transaction.amount),
    formatAmount(remainingBalance),
    remainingBalance === 0 ? "تم" : "وصل الحساب",
  ];
}

async function updateEvent(adminClient, eventId, updates) {
  const { error } = await adminClient
    .from("whatsapp_notification_events")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("id", eventId);
  if (error) throw error;
}

export async function sendWhatsAppEvent(
  adminClient,
  { eventType, transaction, person, remainingBalance }
) {
  if (!eventTemplates[eventType]) {
    throw new Error("نوع إشعار WhatsApp غير صالح");
  }
  const recipient = normalizePhone(person.phone);
  if (!recipient) return { sent: false, skipped: true, reason: "رقم الهاتف غير صالح أو غير مسجل" };

  const config = getWhatsAppConfig(eventType);
  const eventKey = `${eventType}:${transaction.id}`;
  const { data: event, error: insertError } = await adminClient
    .from("whatsapp_notification_events")
    .insert({
      event_key: eventKey,
      event_type: eventType,
      transaction_id: String(transaction.id),
      person_id: String(person.id),
      status: "sending",
    })
    .select("id")
    .single();

  if (insertError?.code === "23505") {
    return { sent: false, duplicate: true };
  }
  if (insertError) throw insertError;

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "template",
    template: {
      name: config.templateName,
      language: { code: config.language },
      components: [
        {
          type: "body",
          parameters: templateParameters(
            eventType,
            person,
            transaction,
            remainingBalance
          ).map((text) => ({ type: "text", text })),
        },
      ],
    },
  };

  try {
    const response = await fetch(
      `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );
    const result = await response.json();

    if (!response.ok) {
      const message = result?.error?.message || "رفض WhatsApp إرسال الرسالة";
      await updateEvent(adminClient, event.id, { status: "failed", error: message });
      return { sent: false, error: message };
    }

    await updateEvent(adminClient, event.id, {
      status: "sent",
      provider_message_id: result?.messages?.[0]?.id || null,
      sent_at: new Date().toISOString(),
      error: null,
    });
    return { sent: true };
  } catch (error) {
    await updateEvent(adminClient, event.id, {
      status: "failed",
      error: error?.message || "تعذر الاتصال بخدمة WhatsApp",
    });
    return { sent: false, error: error?.message || "تعذر الاتصال بخدمة WhatsApp" };
  }
}

export function sendJson(response, status, body) {
  return response
    .status(status)
    .setHeader("Content-Type", "application/json")
    .send(JSON.stringify(body));
}
