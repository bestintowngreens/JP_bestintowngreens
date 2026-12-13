// Support contact details, set in the frontend's Vercel environment.
// Channels left empty are hidden on the Support page.
//   VITE_SUPPORT_PHONE      e.g. +919999999999
//   VITE_SUPPORT_WHATSAPP   e.g. 919999999999 (digits only, with country code)
//   VITE_SUPPORT_EMAIL      e.g. support@yourdomain.in
//   VITE_SUPPORT_HOURS      e.g. Every day, 9 AM to 9 PM

const env = (key: string) => ((import.meta.env[key] as string | undefined) ?? "").trim();

export const SUPPORT = {
  phone: env("VITE_SUPPORT_PHONE"),
  whatsapp: env("VITE_SUPPORT_WHATSAPP").replace(/\D/g, ""),
  email: env("VITE_SUPPORT_EMAIL"),
  hours: env("VITE_SUPPORT_HOURS") || "24/7, every day",
};
