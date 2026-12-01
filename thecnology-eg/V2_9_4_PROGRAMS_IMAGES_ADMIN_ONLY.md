# v2.9.4 - program images managed only from admin

- Removed assets/programs (about 5.7 MB) from the project. The 5 seeded programs no longer carry images in code.
- Admin > Programs: images work like products. Pick from device (compressed to WebP in the browser), delete, reorder and add by link. Everything applies when you press Save/Add, also for a new program (no need to save first).
- Server: POST/PUT /api/admin/programs accept multipart (field "data" + files "images"). Removed images that were uploaded to Cloudinary are deleted from Cloudinary on save.
- One-time migration on first /api/programs or admin load after deploy: dead /assets/programs/... paths are removed from existing programs in the DB (programs stay). Re-upload the images from admin.
- Programs without images show the existing placeholder on the public pages.
- sw cache: technology-store-v11-9-4-programs-admin-images
