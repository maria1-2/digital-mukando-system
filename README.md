# Mukando Digital System

A mobile savings and lending group management system with:
- Deep emerald green design
- JWT-based authentication
- Loan management with approval workflows
- Contribution tracking with receipts
- Admin panel for member management
- Investment records with budget vs actual tracking
- Real-time notifications

## Structure

```
our_mukando/
├── backend/          # Django REST Framework API
│   ├── mukando_system/   # Django project config
│   ├── mukando_app/      # Main application
│   ├── requirements.txt
│   └── manage.py
├── mobile/           # React Native (Expo) mobile app
│   ├── app/          # Expo Router screens
│   ├── components/   # Reusable UI components
│   ├── context/      # React Context providers
│   ├── constants/    # Theme/colors
│   └── app.json
└── README.md
```

## Quick Start

See `backend/README.md` and `mobile/README.md` for setup instructions.
