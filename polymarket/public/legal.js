// Fills in the business name / contact email from server config (CONTACT_EMAIL, BUSINESS_NAME).
fetch('/api/plan').then((r) => r.json()).then((p) => {
  document.querySelectorAll('[data-business]').forEach((e) => (e.textContent = p.business));
  if (p.contact) {
    document.querySelectorAll('[data-contact]').forEach((e) => (e.textContent = p.contact));
    document.querySelectorAll('[data-contact-link]').forEach((e) => (e.href = 'mailto:' + p.contact));
  }
}).catch(() => {});
