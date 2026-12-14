KG BURGERS ADMIN DASHBOARD - FIXED PACKAGE

FILES
- index.html, style.css, app.js, config.js: replace the existing admin-dashboard files with these files.
- Admin header loads the logo from the public GitHub raw image URL supplied in the conversation. For offline/self-contained hosting, download that image and save it as assets/kg-burgers-logo.jpg, then change the img src in index.html to that local path.
- supabase/functions/create-driver/index.ts: deploy as the Supabase Edge Function named create-driver.

IMPORTANT CONFIG
config.js contains the project's frontend URL and publishable key. A publishable key is intended for frontend use. NEVER put the service-role key in config.js or any public file.

DEPLOY THE EDGE FUNCTION
1. In Supabase Dashboard, open Edge Functions and create a function named create-driver.
2. Paste the contents of supabase/functions/create-driver/index.ts.
3. In Edge Function Secrets, ensure SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are configured. Supabase normally supplies project URL / anon key; add the service-role key only in the server-side secrets panel.
4. Deploy the function.
5. Do not disable JWT verification. The function verifies the caller's bearer token and checks profiles.role='admin' and profiles.is_active=true.

DEPLOY THE WEBSITE
- Upload the contents of this folder to the existing Netlify admin-dashboard publish folder (the index.html must be at the published root).
- The logo currently loads from the public GitHub raw URL. For a self-contained deploy, save it at assets/kg-burgers-logo.jpg and use that local src instead.
- Keep config.js beside index.html.

WHAT WAS FIXED / ADDED
- Driver table now reads vehicles.vehicle_number (the old display referenced registration_no, which is not the supplied schema field).
- Driver account creation creates the Supabase Auth user, profiles row and drivers row together, with rollback if a database insert fails.
- Driver login is created with email_confirm=true; the driver should use the exact email and password entered by admin. The Flutter app still must validate role='driver' and active status.
- Live tracking refreshes every 10 seconds and no longer recenters the map every refresh. It shows Online / recently seen / Offline based on last recorded GPS timestamp.
- GPS History screen plots the selected driver's recorded points for a date range and lists the points.
- Reports CSV export is enabled after a non-empty report is generated.
- Admin profile is checked before showing the dashboard.

TESTING NOTES
- This package has not been deployed to the user's Supabase/Netlify projects from this chat. Deploy the function and site, then test with one temporary driver account first.
- Live GPS requires the driver app to upload rows into public.location_points and the admin account's RLS policy to allow reading those rows.
- GPS history uses location_points.recorded_at, latitude, longitude, speed_kmh and accuracy_m.
- The app uses the supplied database fields: drivers.profile_id, profiles, vehicles.vehicle_number, duty_sessions.status, deliveries.created_by and location_points.
- If the Edge Function returns a missing-column or constraint error, it means the live database schema differs from the schema previously described; do not add secrets to frontend config.
