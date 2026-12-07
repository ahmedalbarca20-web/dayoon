import { supabase } from "./supabase";

async function readApiResponse(response) {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("json")) {
    throw new Error(
      "مسار API غير شغال في Vite. شغّل المشروع عبر `vercel dev` أو استخدم نسخة Vercel المنشورة."
    );
  }
  return response.json();
}

export async function notifyWhatsAppEvent(transactionId, eventType) {
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.access_token) throw new Error("جلسة الدخول غير متوفرة لإرسال الإشعار");

  const response = await fetch("/api/whatsapp-notify", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ transactionId, eventType }),
  });
  const result = await readApiResponse(response);

  if (!response.ok) {
    throw new Error(result?.error || "تعذر إرسال إشعار WhatsApp");
  }
  return result;
}

async function requestManualReminders(method, body) {
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.access_token) throw new Error("جلسة الدخول غير متوفرة");

  const response = await fetch("/api/whatsapp-reminders", {
    method,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await readApiResponse(response);

  if (!response.ok) {
    throw new Error(result?.error || "تعذر تنفيذ طلب التذكيرات");
  }
  return result;
}

export async function getWhatsAppReminders() {
  return requestManualReminders("GET");
}

export async function openWhatsAppReminder(transactionId) {
  return requestManualReminders("POST", { action: "open", transactionId });
}

export async function confirmWhatsAppReminder(transactionId) {
  return requestManualReminders("POST", { action: "confirm", transactionId });
}
