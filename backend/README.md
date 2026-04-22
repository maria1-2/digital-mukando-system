# Mukando Digital System — Backend (Django REST Framework)

## Setup

### 1. Create virtual environment
```bash
python -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
```

### 2. Install dependencies
```bash
pip install -r requirements.txt
```

### 3. Configure PostgreSQL
Set these environment variables before running the app:

```bash
POSTGRES_DB=mukando_db
POSTGRES_USER=postgres
POSTGRES_PASSWORD=your_password
POSTGRES_HOST=127.0.0.1
POSTGRES_PORT=5432
```

### 4. Run migrations
```bash
python manage.py makemigrations
python manage.py migrate
```

### 5. Create superuser (admin)
```bash
python manage.py createsuperuser
```

### 6. Start server
```bash
python manage.py runserver 0.0.0.0:8000
```

Use `0.0.0.0:8000` when testing from Expo Go on a phone so the device can reach the server over your LAN.

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /api/auth/login/ | Login (returns JWT tokens) |
| POST | /api/auth/register/ | Register new member |
| POST | /api/auth/forgot-password/ | Request password reset |
| GET | /api/auth/me/ | Current user profile |
| GET | /api/members/ | List all members (admin) |
| PATCH | /api/members/{id}/ | Update member (status/role) |
| GET/POST | /api/contributions/ | List/make contributions |
| GET/POST | /api/loans/ | List/request loans |
| POST | /api/loans/{id}/approve/ | Approve loan (admin) |
| POST | /api/loans/{id}/reject/ | Reject loan (admin) |
| POST | /api/loans/{id}/repay/ | Record repayment |
| GET/POST | /api/investments/ | Investment records (admin) |
| GET | /api/notifications/ | User notifications |
| POST | /api/notifications/{id}/read/ | Mark notification read |

## API Docs
Visit http://localhost:8000/api/docs/ for Swagger UI documentation.

## Deploy on Render

This repository now includes a Render blueprint file at `render.yaml` (project root) for quick provisioning.

### Option 1: Blueprint deploy (recommended)
1. Push this repository to GitHub.
2. In Render, create a new Blueprint and select your repository.
3. Render will create:
	- `mukando-backend` web service
	- `mukando-db` PostgreSQL database
4. In the web service environment variables, set:
	- `CORS_ALLOWED_ORIGINS` (comma-separated frontend origins)
	- `CSRF_TRUSTED_ORIGINS` (comma-separated HTTPS origins)
5. Deploy and open:
	- `https://<your-render-service>.onrender.com/api/docs/`

### Option 2: Manual web service setup
If you do not use Blueprint:

- Root directory: `backend`
- Build command:
  `pip install -r requirements.txt && python manage.py collectstatic --noinput && python manage.py migrate`
- Start command:
  `gunicorn mukando_system.wsgi:application --bind 0.0.0.0:$PORT`

Required environment variables:
- `SECRET_KEY`
- `DEBUG=False`
- `DATABASE_URL` (from Render Postgres)
- `CORS_ALLOWED_ORIGINS`
- `CSRF_TRUSTED_ORIGINS`

### Mobile app API URL
After backend deployment, set mobile API base URL to:

`https://<your-render-service>.onrender.com/api`

For EAS preview APK builds, update `EXPO_PUBLIC_API_URL` in `mobile/eas.json` before building.
