export interface Strings { placeholder: string; send: string; close: string; open: string; typing: string; sources: string; helpful: string; notHelpful: string; handoff: string; error: string; retry: string; confirm: string; cancel: string; poweredBy: string; newChat: string }

const en: Strings = { placeholder: "Type your message…", send: "Send", close: "Close chat", open: "Open chat", typing: "Typing…", sources: "Sources", helpful: "Helpful", notHelpful: "Not helpful", handoff: "A team member will join this conversation shortly.", error: "Something went wrong. Please try again.", retry: "Retry", confirm: "Confirm", cancel: "Cancel", poweredBy: "Powered by Agentbase", newChat: "New chat" };
export const STRINGS: Record<string, Strings> = {
  en,
  es: { ...en, placeholder: "Escribe tu mensaje…", send: "Enviar", close: "Cerrar chat", open: "Abrir chat", typing: "Escribiendo…", sources: "Fuentes", helpful: "Útil", notHelpful: "No útil", handoff: "Un miembro del equipo se unirá en breve.", error: "Algo salió mal. Inténtalo de nuevo.", retry: "Reintentar", confirm: "Confirmar", cancel: "Cancelar", newChat: "Nuevo chat" },
  fr: { ...en, placeholder: "Écrivez votre message…", send: "Envoyer", close: "Fermer le chat", open: "Ouvrir le chat", typing: "En train d’écrire…", sources: "Sources", helpful: "Utile", notHelpful: "Pas utile", handoff: "Un membre de l’équipe va bientôt rejoindre la conversation.", error: "Une erreur est survenue. Réessayez.", retry: "Réessayer", confirm: "Confirmer", cancel: "Annuler", newChat: "Nouveau chat" },
  de: { ...en, placeholder: "Nachricht eingeben…", send: "Senden", close: "Chat schließen", open: "Chat öffnen", typing: "Schreibt…", sources: "Quellen", helpful: "Hilfreich", notHelpful: "Nicht hilfreich", handoff: "Ein Teammitglied schaltet sich in Kürze zu.", error: "Etwas ist schiefgelaufen. Bitte erneut versuchen.", retry: "Erneut", confirm: "Bestätigen", cancel: "Abbrechen", newChat: "Neuer Chat" },
  hi: { ...en, placeholder: "अपना संदेश लिखें…", send: "भेजें", close: "चैट बंद करें", open: "चैट खोलें", typing: "लिख रहा है…", sources: "स्रोत", helpful: "उपयोगी", notHelpful: "उपयोगी नहीं", handoff: "टीम का एक सदस्य जल्द ही जुड़ेगा।", error: "कुछ गलत हो गया। कृपया पुनः प्रयास करें।", retry: "पुनः प्रयास", confirm: "पुष्टि करें", cancel: "रद्द करें", newChat: "नई चैट" },
  ar: { ...en, placeholder: "اكتب رسالتك…", send: "إرسال", close: "إغلاق الدردشة", open: "فتح الدردشة", typing: "يكتب…", sources: "المصادر", helpful: "مفيد", notHelpful: "غير مفيد", handoff: "سينضم أحد أعضاء الفريق قريبًا.", error: "حدث خطأ. حاول مرة أخرى.", retry: "إعادة المحاولة", confirm: "تأكيد", cancel: "إلغاء", newChat: "محادثة جديدة" },
};
export const RTL = new Set(["ar", "he", "fa", "ur"]);

export function pickLang(preferred: string[], supported: string[]): string {
  for (const p of [...preferred, navigator.language]) {
    const base = p.toLowerCase().split("-")[0]!;
    if (STRINGS[base] && (supported.length === 0 || supported.includes(base))) return base;
  }
  return "en";
}
