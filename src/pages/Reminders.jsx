import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Loader2,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import {
  confirmWhatsAppReminder,
  getWhatsAppReminders,
  openWhatsAppReminder,
} from "../services/whatsapp";

function formatAmount(value) {
  return Math.abs(Number(value) || 0).toLocaleString("ar-EG");
}

function formatDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value || "—";
  return new Intl.DateTimeFormat("ar", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function getStatusLabel(status) {
  if (status === "sent") return "تم تأكيد الإرسال";
  if (status === "opened") return "فُتحت الرسالة — بانتظار تأكيدك";
  if (status === "sending" || status === "failed") return "تحتاج مراجعة سجل الإشعارات";
  return "لم يُرسل تذكير";
}

export default function Reminders() {
  const [reminders, setReminders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadReminders = useCallback(async () => {
    try {
      const result = await getWhatsAppReminders();
      setReminders(result.reminders || []);
    } catch (requestError) {
      console.error("تعذر تحميل تذكيرات واتساب:", requestError);
      setError(requestError?.message || "تعذر تحميل قائمة التذكيرات");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    getWhatsAppReminders()
      .then((result) => {
        if (!cancelled) setReminders(result.reminders || []);
      })
      .catch((requestError) => {
        console.error("تعذر تحميل تذكيرات واتساب:", requestError);
        if (!cancelled) {
          setError(requestError?.message || "تعذر تحميل قائمة التذكيرات");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function handleRefresh() {
    setLoading(true);
    setError("");
    loadReminders();
  }

  async function handleOpenWhatsApp(reminder) {
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setError("اسمح بالنوافذ المنبثقة لهذا الموقع حتى يفتح واتساب");
      return;
    }

    try {
      setWorkingId(reminder.transactionId);
      setError("");
      setNotice("");
      const result = await openWhatsAppReminder(reminder.transactionId);
      if (result.alreadySent) {
        popup.close();
        setNotice("هذا التذكير مسجل كمرسل سابقاً");
        await loadReminders();
        return;
      }

      popup.location.href = result.url;
      popup.opener = null;
      setNotice("أرسل الرسالة من واتساب، ثم ارجع واضغط «تأكيد الإرسال»");
      await loadReminders();
    } catch (requestError) {
      popup.close();
      console.error("تعذر فتح تذكير واتساب:", requestError);
      setError(requestError?.message || "تعذر فتح رسالة واتساب");
    } finally {
      setWorkingId(null);
    }
  }

  async function handleConfirmSent(reminder) {
    if (!window.confirm("هل أرسلت الرسالة فعلاً من واتساب؟")) return;

    try {
      setWorkingId(reminder.transactionId);
      setError("");
      setNotice("");
      await confirmWhatsAppReminder(reminder.transactionId);
      setNotice("تم تسجيل التذكير كمرسل");
      await loadReminders();
    } catch (requestError) {
      console.error("تعذر تسجيل تأكيد التذكير:", requestError);
      setError(requestError?.message || "تعذر تسجيل تأكيد الإرسال");
    } finally {
      setWorkingId(null);
    }
  }

  return (
    <div dir="rtl" className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            تذكيرات الاستحقاق
          </h1>
          <p className="mt-1 text-sm font-medium text-slate-500">
            الديون غير المسددة التي تستحق خلال الأيام الثلاثة القادمة
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          {loading ? (
            <Loader2 size={17} className="animate-spin" />
          ) : (
            <RefreshCw size={17} />
          )}
          تحديث القائمة
        </button>
      </div>

      <div className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-800">
        <AlertCircle size={19} className="mt-0.5 shrink-0" />
        <p>
          زر واتساب يفتح رسالة جاهزة فقط. اضغط إرسال داخل واتساب، ثم ارجع إلى هنا
          واضغط «تأكيد الإرسال» حتى تُسجّل الحالة في النظام.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex min-h-56 items-center justify-center gap-3 text-slate-500">
          <Loader2 size={22} className="animate-spin text-blue-600" />
          <span className="text-sm font-semibold">جاري تحميل القائمة...</span>
        </div>
      ) : reminders.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <BellRing size={38} className="mx-auto text-slate-300" />
          <h2 className="mt-3 font-bold text-slate-800">لا توجد استحقاقات قريبة</h2>
          <p className="mt-1 text-sm text-slate-500">
            ستظهر هنا الديون غير المسددة التي لها تاريخ انتهاء خلال 3 أيام.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {reminders.map((reminder) => {
            const busy = workingId === reminder.transactionId;
            const blocked =
              reminder.status === "sending" || reminder.status === "failed";
            const phoneMissing = !reminder.phone;

            return (
              <article
                key={reminder.transactionId}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="space-y-2">
                    <h2 className="text-base font-extrabold text-slate-900">
                      {reminder.personName || "بدون اسم"}
                    </h2>
                    <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarClock size={16} className="text-amber-600" />
                        الاستحقاق: {formatDate(reminder.expiry)}
                      </span>
                      <span>مبلغ الدين: {formatAmount(reminder.amount)}</span>
                      <span className="font-bold text-rose-700">
                        الرصيد المتبقي: {formatAmount(reminder.balance)}
                      </span>
                      {reminder.phone && (
                        <span dir="ltr">{reminder.phone}</span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-slate-500">
                      {getStatusLabel(reminder.status)}
                      {phoneMissing ? " — أضف رقم الهاتف مع رمز الدولة للشخص" : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {reminder.status !== "sent" && !blocked && (
                      <button
                        type="button"
                        onClick={() => handleOpenWhatsApp(reminder)}
                        disabled={busy || phoneMissing}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {busy ? (
                          <Loader2 size={17} className="animate-spin" />
                        ) : (
                          <MessageCircle size={17} />
                        )}
                        {reminder.status === "opened"
                          ? "إعادة فتح واتساب"
                          : "فتح رسالة واتساب"}
                      </button>
                    )}
                    {reminder.status === "opened" && (
                      <button
                        type="button"
                        onClick={() => handleConfirmSent(reminder)}
                        disabled={busy}
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <CheckCircle2 size={17} />
                        تأكيد الإرسال
                      </button>
                    )}
                    {reminder.status === "sent" && (
                      <span className="inline-flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-2.5 text-sm font-bold text-emerald-700">
                        <CheckCircle2 size={17} />
                        تم
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
