# Yaygenda

A local-first event-planning and vendor marketplace. Plan birthdays, weddings, anniversaries, baby showers, graduations, corporate events, and custom celebrations; find vendors, manage budgets, and keep client conversations together. The API uses FastAPI, SQLite, SQLAlchemy, secure sessions, local uploads, and WebSockets. The responsive React/Vite app includes event-planner, vendor, and admin workspaces.

## Requirements

- Python 3.10+
- Node.js 18+
- npm

## Run locally

Open two terminals from the project directory.

**Terminal 1 — backend**

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
uvicorn main:app --reload
```

**Terminal 2 — frontend**

```powershell
cd frontend
npm install
npm run dev
```

Open the Vite URL (usually `http://localhost:5173`). FastAPI docs are at `http://localhost:8000/docs`. SQLite data is stored in `backend/shadisync.db`; vendor uploads are served from `backend/uploads/`.

The authentication screens are available at `/login` and `/register`. Registration lets people choose an event-planner or vendor account; after sign-in, each role opens its own workspace. The planner supports common event types and custom event names, and displays budgets in Indian Rupees (INR). Customers can filter approved vendor listings by city, event type, category, and price, then open a detail view with the vendor's INR price range, gallery, inclusions, and extra costs. Vendors can select the event types they serve; leaving that list empty means they are open to any event. Customers can message vendors from the detail view, while direct phone and WhatsApp details remain private until the vendor is shortlisted.

## Configuration

The backend defaults to a local SQLite database and allows the Vite dev origin. Optional environment variables:

- `SHADISYNC_ENV`: use `production` to require a configured JWT secret.
- `SHADISYNC_SECRET`: set a private random value of at least 32 characters in production. The development fallback is only for local use.
- `SHADISYNC_ADMIN_EMAIL` and `SHADISYNC_ADMIN_PASSWORD`: optionally bootstrap the first admin account; the password must be at least 12 characters. `SHADISYNC_ADMIN_NAME` is optional.
- `SHADISYNC_DATABASE_URL`: use a different SQLAlchemy database URL.
- `SHADISYNC_ORIGINS`: comma-separated allowed frontend origins.
- `SHADISYNC_ALLOWED_HOSTS`: comma-separated API hostnames; required in production.
- `SHADISYNC_COOKIE_SAMESITE`: `lax` by default; use `none` when the frontend and API are cross-site and both use HTTPS. The Render blueprint sets `none` for the Vercel/Render demo.
- `SHADISYNC_ENFORCE_HTTPS`: HTTPS redirect is enabled by default in production.
- `VITE_API_URL`: frontend API base URL (defaults to port `8000` on the current hostname).
- `SHADISYNC_TWILIO_ACCOUNT_SID`, `SHADISYNC_TWILIO_AUTH_TOKEN`, and `SHADISYNC_TWILIO_VERIFY_SERVICE_SID`: optionally enable phone verification for account recovery using a Twilio Verify service. Registration does not require SMS. Keep these credentials in environment variables, never in source control.

To enable optional phone-based account recovery, create a Twilio Verify service with SMS enabled before configuring these values. In the backend PowerShell terminal, set them before starting FastAPI:

```powershell
$env:SHADISYNC_TWILIO_ACCOUNT_SID = "AC..."
$env:SHADISYNC_TWILIO_AUTH_TOKEN = "your-private-auth-token"
$env:SHADISYNC_TWILIO_VERIFY_SERVICE_SID = "VA..."
uvicorn main:app --reload
```

See the [Twilio Verify API documentation](https://www.twilio.com/docs/verify/api/verification). Trial accounts can only send to recipient numbers verified with Twilio.

Anyone can register with a name, email, password, and account type; no phone number or SMS code is required. For optional password recovery by phone, sign in, open **Account security**, and verify a number using the current password. **Forgot password?** sends a code to the verified number; codes are checked by Twilio Verify and are never stored by Yaygenda. OTP requests are throttled per phone number. Phone recovery requires the Twilio variables above; registration and sign-in do not.

Vendor gallery uploads accept JPG, PNG, WebP, MP4, and WebM files up to 5 MB each. Chat attachments accept JPG, PNG, or WebP up to 5 MB.

### Run the API tests

From `backend/`, install the test dependencies and run the focused API suite:

```powershell
python -m pip install -r requirements-dev.txt
python -m pytest
```

### Install the app

The production frontend build includes a web manifest and service worker so the app can be installed from a supported browser. The service worker caches the app shell and static assets; account data and live features still require the API to be reachable.

## Free public demo hosting

The deployment configuration is for a temporary, no-charge demo: Vercel Hobby hosts the frontend and Render Free hosts the API and PostgreSQL. It is not suitable for real customer data. Render Free services can sleep, the free PostgreSQL database expires after 30 days and has no backups, and uploads on the API filesystem are lost on restarts or redeploys. The blueprint has no persistent disk and creates no paid Render plan; review the provider's current limits before applying it.

For a demo URL, first import the repository into Vercel with `frontend` as the project root and let it generate a `*.vercel.app` URL. Then create Render services from `render.yaml`, setting `SHADISYNC_ORIGINS` to that exact Vercel origin and entering a test admin email/password in the dashboard. After Render deploys, set Vercel's `VITE_API_URL` to the Render API URL and redeploy. For mobile session cookies to work across the Vercel and Render sites, keep `SHADISYNC_COOKIE_SAMESITE=none` on Render. Phone-based recovery is optional; configure all three `SHADISYNC_TWILIO_*` variables in Render only if you want to enable it. Do not configure a custom domain until it has been registered. Keep all provider credentials in their dashboards, never in source control.

Registration and sign-in work without Twilio. Phone-based password recovery requires Twilio Verify credentials and incurs separate messaging costs. Do not invite customers or vendors to use this free demo, and do not enter real personal data. Before upgrading to paid hosting, migrate and verify the database and uploaded files; the free database has no backups and expires after 30 days.

## MVP notes

- Vendor phone and WhatsApp details are hidden until a customer shortlists the vendor.
- New vendor profiles are pending admin approval; admins can approve, reject, and toggle verification.
- Browser sessions use short-lived HttpOnly cookies; unsafe cookie-authenticated requests and WebSocket handshakes are restricted to configured frontend origins. Do not expose the development JWT secret or run production without HTTPS and trusted-host configuration.
- Chat images are stored outside the public vendor uploads folder and can only be fetched by a member of that conversation.
- Quotes are vendor-only structured `quote` messages over a cookie-authenticated WebSocket.
- Availability is managed as a list of blocked calendar dates; bookings and payments are tracked as planner-entered budget data.
- No sample accounts or vendor listings are created. Configure an admin account with the bootstrap variables above to review new vendors.
- Exact vendor addresses and map coordinates remain private unless the vendor enables location sharing. For deployment, add edge-level abuse controls and configure persistent upload/database backups.
- Password recovery requires an SMS provider configuration; do not deploy without provider-side fraud controls and monitoring of OTP spend.
- The `SHADISYNC_*` environment variable names and existing database column names are retained so current deployments and saved plans continue to work after the Yaygenda rebrand.
