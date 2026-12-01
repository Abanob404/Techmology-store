# v2.9.5 - occasions and banners reorganized

Admin > Store settings > "المناسبات والبانرات" is now a list of occasions instead of two fixed forms.

- Each occasion has: name, start/end dates, enable switch, optional top banner (text, button, link, background image), effect (snow, hearts, spring, autumn, Ramadan, Eid, confetti) with intensity, and a short greeting message.
- Status badge per occasion: active now / scheduled / ended / disabled. Prepare as many as you want in advance; each one starts and stops by its dates.
- Ready presets: New Year, Ramadan, Eid al-Fitr, Eid al-Adha, White Friday, Valentine, Mother's Day, Back to school, Winter, custom. Fixed-date ones get the next upcoming dates. Ramadan and the Eids move every year, so they start disabled with no dates: set the dates, then enable.
- Duplicate, delete, live banner preview, 6-second effect preview. One save button with an unsaved-changes bar.
- Existing settings are moved into the list the first time the page opens (nothing is lost; press "حفظ المناسبات" once to lock it in). If the old banner and effect had different dates, they become two occasions.
- If several occasions are active together, the one that started last is shown (one banner and one effect at a time).
- Storefront code is unchanged. The server fills the same fields it always read (promoBanner*, seasonal*) from the active occasion. Reduce Motion still turns the effect off.
- Banner images are uploaded per occasion (Cloudinary), replaced/removed images are deleted from Cloudinary.
- New files: occasions-admin.js, occasions-admin.css, tests/occasions.test.js. sw cache: technology-store-v11-9-5-occasions-admin.
