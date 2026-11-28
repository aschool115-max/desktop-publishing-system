# Desktop Publishing Management System

A starter web application for a desktop publishing center. It supports customers, a service catalogue, job/sales entry, printable receipts, expenses, basic reports, CSV export, and staff accounts.

## Important status
This is an initial MVP starter, not a fully hardened production system. Before using it for important live business records, add CSRF protection, request rate limiting, stronger validation, account recovery, database backups/restore tests, monitoring, and a reviewed refund/void process. CSV export is included; native XLSX export and inventory are not yet included.

## Free hosting architecture
- GitHub: private source-code repository.
- Render: free web service (may sleep when idle).
- Neon: PostgreSQL database free tier. Use Neon for the database rather than Render's free database, which may expire after 30 days.
- Free-tier terms and quotas can change; check provider terms before relying on them.

## Local setup
1. Install Node.js 20+.
2. Create a PostgreSQL database and run `psql "$DATABASE_URL" -f schema.sql`.
3. Copy `.env.example` to `.env` and enter your database URL and a long random `SESSION_SECRET`.
4. Run `npm install` then `npm start`.
5. Visit `http://localhost:3000`.

## Create the first Super Administrator
Generate a password hash:
```bash
node -e "console.log(require('bcryptjs').hashSync('ChooseYourOwnStrongPassword', 12))"
```
Then insert a user into PostgreSQL, replacing the values:
```sql
INSERT INTO users(username, full_name, password_hash, role)
VALUES ('owner', 'Business Owner', 'PASTE_HASH_HERE', 'super_admin');
```
Do not use the example password as your real password.

## Deploy
1. Push this project to a private GitHub repository.
2. Create a Neon project and copy its PostgreSQL connection string. Keep it secret.
3. In Neon SQL Editor, run the contents of `schema.sql`.
4. In Render, create a new Web Service from the GitHub repository, or use the included `render.yaml` blueprint.
5. Set `DATABASE_URL` to the Neon connection string and `SESSION_SECRET` to a long random secret. Set `BUSINESS_NAME` and your actual `USD_TO_LRD` rate.
6. Deploy and create the first administrator using the SQL above in Neon SQL Editor.
7. Test login, data entry, receipts, permissions, exports, and backups before real use.

## Roles
- `super_admin`: owner-level access
- `admin`: administration
- `manager`: expenses, reports, services and customer management
- `cashier`: customer and sales entry
- `operator`: job entry

Never share database credentials, session secrets, password hashes, or staff passwords.
