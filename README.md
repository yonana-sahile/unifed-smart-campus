<div align="center">

<img src="unifed_frontend/src/assets/mau_university_log.jpg" alt="Mekdela Amba University Logo" width="130" />

# 🎓 Mekdela Amba University: Unified Smart Campus Management System

**USCMS** · A microservice-based digital campus platform for academic, administrative, clearance, material and clinic services.

[![Django](https://img.shields.io/badge/Django-REST-092E20?style=flat-square&logo=django&logoColor=white)](https://www.djangoproject.com/)
[![DRF](https://img.shields.io/badge/DRF-3.14+-A30000?style=flat-square)](https://www.django-rest-framework.org/)
[![JWT](https://img.shields.io/badge/Auth-JWT-000000?style=flat-square&logo=jsonwebtokens&logoColor=white)](https://jwt.io/)
[![React](https://img.shields.io/badge/React-18+-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-5.x-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vitejs.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-dev-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)](https://www.docker.com/)
![Architecture](https://img.shields.io/badge/Architecture-Microservices-orange?style=flat-square)
![Languages](https://img.shields.io/badge/Languages-English%20%7C%20አማርኛ-blueviolet?style=flat-square)
![Status](https://img.shields.io/badge/Status-Active-success?style=flat-square)

[✨ Features](#-key-features) &nbsp;•&nbsp;
[🧩 Modules](#-platform-modules) &nbsp;•&nbsp;
[🏗️ Architecture](#️-system-architecture) &nbsp;•&nbsp;
[🚀 Quick Start](#-getting-started) &nbsp;•&nbsp;
[📡 API](#-api-reference) &nbsp;•&nbsp;
[🛠️ Help](#️-troubleshooting)

</div>

---

> ### 💡 In one sentence
> One campus, one login, many services: academics, **paperless graduation clearance**, **material & property management** and **clinic management**, each running as an independent service behind a single React frontend.

---

## 📌 Table of Contents

- [📖 Overview](#-overview)
- [🧩 Platform Modules](#-platform-modules)
- [✨ Key Features](#-key-features)
  - [🎓 Academic Management](#-academic-management)
  - [📝 Clearance System](#-clearance-system)
  - [📦 Material Management System (MMS)](#-material-management-system-mms)
  - [🏥 Clinic Management System](#-clinic-management-system)
  - [🎥 Media, News & Live Teaching](#-media-news--live-teaching)
  - [🤖 AI-Powered Features](#-ai-powered-features)
  - [🏠 Dormitory Management](#-dormitory-management)
  - [🏛️ Administrative & Financial](#️-administrative--financial)
- [🧑‍🤝‍🧑 Roles & Dashboards](#-roles--dashboards)
- [🏗️ System Architecture](#️-system-architecture)
- [🔄 Clearance Workflow](#-clearance-workflow)
- [🛠️ Tech Stack](#️-tech-stack)
- [📁 Project Structure](#-project-structure)
- [🚀 Getting Started](#-getting-started)
- [🔑 Environment Variables](#-environment-variables)
- [📡 API Reference](#-api-reference)
- [🔐 Default Logins](#-default-logins)
- [🔒 Security Notes](#-security-notes)
- [🧪 Testing](#-testing)
- [🛠️ Troubleshooting](#️-troubleshooting)
- [🗺️ Roadmap](#️-roadmap)
- [🤝 Contributing](#-contributing)
- [📄 License](#-license)

---

## 📖 Overview

**Mekdela Amba University Smart Campus (USCMS)** is a unified, role-based platform that digitizes the academic, administrative, financial, logistical and health services of a modern university.

It is built on a **microservice architecture**: each business domain runs as its own Django REST service with its own data and API, while a single **React + TypeScript (Vite)** frontend gives every user one login and one dashboard.

| Service | Domain | What it replaces |
|---|---|---|
| 🧠 **Core Campus Service** | Academics, users, finance, media, AI | Paper registration, manual grading, notice boards |
| 📝 **Clearance Service** | Graduation clearance across 12 departments | Walking from office to office for signatures |
| 📦 **Material Management (MMS)** | Procurement, stores, assets, gate passes (module of the Core Service) | Paper store ledgers and bin cards |
| 🏥 **Clinic Management** | Patient records, visits, pharmacy (module of the Core Service) | Paper patient cards and logbooks |

---

## 🧩 Platform Modules

| | Module | Highlights |
|:-:|---|---|
| 🎓 | **Academic** | Courses, grades, attendance, online exams, transcripts |
| 📝 | **Clearance** | 11-stage approval chain, payments, chat, certificate issuance |
| 📦 | **MMS** | Procurement, stock, assets, barcode tags, audits, gate passes |
| 🏥 | **Clinic** | Patient registry, consultations, prescriptions, medical clearance |
| 🏠 | **Dormitory** | Room allocation and maintenance tickets |
| 🎥 | **Media & News** | Campus broadcast network and live ticker |
| 💻 | **Live Teaching** | Zoom-style classrooms and recordings |
| 🤖 | **AI Assistant** | Academic copilot, exam generator, dropout risk predictor |

---

## ✨ Key Features

### 🎓 Academic Management
- **Course Catalog & Registration**: enroll, drop, prerequisite validation, seat capacity
- **Grade Management**: continuous assessment + mid-exam + final exam → automated letter grade & GPA
- **Attendance Tracking**: minimum-threshold enforcement with a real-time ledger
- **Live Attendance Check-In**: instructor opens a time-boxed session with a 6-character code; the ledger is updated exactly once when the window closes
- **Online Examinations**: timed, auto-submitting exams with MCQ, True/False and short-answer questions
- **Transcripts & Certificates**: digitally generated academic records

### 📝 Clearance System

Paperless graduation clearance: students apply online, and **12 departments** approve or reject each stage in real time.

<table>
<tr>
<td width="33%" valign="top">

#### 🎓 Student
- 🔐 Register with student ID (validated against the university CSV registry) + OTP verification
- 📝 Submit the graduation clearance form
- 📊 Real-time progress across all departments
- 💬 Live chat with each staff department
- 💳 Pay library / cafeteria / dormitory fines (Telebirr / CBE / Awash / BOA) and upload receipts
- 📄 View and print the cost-sharing promissory contract (Form CS-04)
- 🏆 Download the final clearance certificate and graduation dossier
- 🗺️ Campus map and office directory

</td>
<td width="33%" valign="top">

#### 🧑‍💼 Staff (12 departments)
- 📋 Department dashboard with pending student forms
- ✅ Approve or reject with notes
- ☑️ Staff checklist manager
- 💰 Verify payments and mark fines as cleared
- 💬 Chat with students
- 📈 Per-department statistics

</td>
<td width="33%" valign="top">

#### 🛡️ Admin
- 👥 User management (create staff, change roles)
- 📥 Upload the valid-student CSV (source of truth)
- 📊 CSV statistics (registration rate, active students)
- 🗂️ Manage colleges, departments and buildings
- ⚙️ Manage payment methods
- 🔑 API keys and developer API portal

</td>
</tr>
</table>

**Also included:** ✅ public certificate verification page · 🔑 API-key authentication (`apikeys` app) · 🌐 English + Amharic UI.

> **Approval chain:**
> `Dept. Head` → `Library` → `Cafeteria` → `Psychology` → `Sports` → `Campus Police` → `Cooperation` → `DOP` → `Student Affairs` → `Dormitory` → `Registrar`

### 📦 Material Management System (MMS)

A full university property and logistics module covering the lifecycle of every item, from purchase to disposal. Each capability is a tab in the `components/mms/` UI:

| Tab | Component | Purpose |
|---|---|---|
| 🛒 **Procurement Orders** | `ProcurementOrdersTab.tsx` | Raise, approve and track purchase orders |
| 🗃️ **Stock Bin Card** | `StockBinCardTab.tsx` | Per-item stock ledger: receipts, issues and running balance |
| 🔁 **Inter-Store Transfers** | `InterStoreTransfersTab.tsx` | Move materials between stores with an audit trail |
| 🏷️ **Barcode Tag Printing** | `BarcodeTagPrintingTab.tsx` | Generate and print asset barcode tags |
| 🔍 **Physical Audit** | `PhysicalAuditTab.tsx` | Periodic stock-take against system records |
| ↩️ **Property Returns** | `PropertyReturnsTab.tsx` | Record returned property (also feeds graduation clearance) |
| 🛠️ **Maintenance Orders** | `MaintenanceOrdersTab.tsx` | Request and track repairs of assets |
| 🗑️ **Asset Disposal** | `AssetDisposalTab.tsx` | Retire, write off or dispose of assets |
| 🚪 **Campus Gate Pass** | `CampusGatePassTab.tsx` | Authorize materials leaving the campus |
| ⚗️ **Chemical Safety** | `ChemicalSafetyTab.tsx` | Track hazardous laboratory chemicals |
| 💼 **Department Budgets** | `DepartmentBudgetsTab.tsx` | Grants, donor-funded projects, asset tags, custodians and values (ETB) |

### 🏥 Clinic Management System
- 🧾 **Patient Registry**: student and staff health records linked to university IDs
- 🩺 **Consultations & Visits**: appointment queue, diagnosis and treatment notes
- 💊 **Pharmacy & Prescriptions**: dispensing and medicine stock tracking
- 📄 **Medical Certificates**: issue sick-leave and medical clearance documents
- 📊 **Clinic Reports**: visit statistics and common-condition dashboards
- 🔒 **Privacy-first access**: only clinic roles can view medical data

### 🎥 Media, News & Live Teaching
- **`CampusMediaBroadcast.tsx`**: admin video upload and public playback (news, graduation, tech expo, research, presidential addresses) with views and likes
- **`CampusNewsTopBar.tsx`** / **`CampusNewsAdminModal.tsx`**: animated live ticker and rich announcement composer with audit trail
- **`InstructorZoomManager.tsx`** / **`ZoomClassroomModal.tsx`** / **`StudentZoomLearningHub.tsx`**: schedule or instantly start live sessions, speaker/gallery view, notes tab and recordings archive

### 🤖 AI-Powered Features
- **`FloatingAIAssistant.tsx`**: always-available AI copilot for academic guidance
- **Smart Exam Generator**: AI-assisted MCQ / True-False question generation
- **Dropout Risk Predictor**: data-driven student risk classification
- **Clearance AI Chat Assistant**: helps students through the clearance process

### 🏠 Dormitory Management
- **`DormDashboard.tsx`**: live block occupancy, bed availability and open-ticket metrics
- **`RoomAllocationView.tsx`**: browse beds by block, self-assign or transfer rooms
- **`MaintenancePortal.tsx`**: report plumbing / electrical / furniture issues and track repair status
- **Automatic occupancy sync** on assignment, transfer, termination or deletion
- Dormitory staff also approve the **dormitory stage** of graduation clearance

### 🏛️ Administrative & Financial
- **`SmartClearancePortal.tsx`**: entry point to the clearance workflow
- **`FinanceOfficerDashboard.tsx`**: fee payments, cost-sharing, scholarships
- **`SmartCampusFacilities.tsx`**: labs, auditoriums, seminar rooms, library cubicle booking
- **`LibraryStaffDashboard.tsx`**: resource management and clearance approvals
- **`AuditorDashboard.tsx`**: read-only compliance and audit-log access

---

## 🧑‍🤝‍🧑 Roles & Dashboards

| Dashboard Component | Role |
|---|---|
| `StudentDashboard.tsx` | **STUDENT**: enroll, exams, grades, transcripts, Zoom, clearance, facility booking |
| `InstructorDashboard.tsx` | **INSTRUCTOR**: materials, grading, live lectures |
| `DepartmentHeadDashboard.tsx` | **DEPARTMENT HEAD**: course outlines, analytics, first clearance approval |
| `DeanDashboard.tsx` | **DEAN**: college analytics, honors approval |
| `AdminDashboard.tsx` | **ADMIN**: full system access, users, media, CSV registry, API keys |
| `FinanceOfficerDashboard.tsx` | **FINANCE OFFICER**: payments, cost-sharing, scholarships |
| `LibraryStaffDashboard.tsx` | **LIBRARY STAFF**: resources and clearance |
| `AuditorDashboard.tsx` | **AUDITOR**: read-only audit access |
| MMS tabs (`components/mms/`) | **STORE / PROPERTY / PROCUREMENT OFFICERS**: material management |
| Clinic dashboards | **CLINIC STAFF**: doctors, nurses, pharmacists |
| 12 clearance staff pages | **LIBRARIAN, CAFETERIA, PSYCHOLOGY, SPORT MASTER, CAMPUS POLICE, COOPERATION & SHARING, DOP COORDINATOR, STUDENT AFFAIRS, DORMITORY, REGISTRAR** |

---

## 🏗️ System Architecture

```mermaid
flowchart LR
    subgraph CLIENT["⚛️ unifed_frontend (React + TypeScript + Vite)"]
        UI["Role dashboards<br/>MMS · Clearance · Clinic · Academic"]
    end

    GW{{"🔐 JWT / API-key auth<br/>REST /api/"}}

    subgraph SERVICES["🐍 Django REST services"]
        CORE["🧠 Core Campus Service · unifiedbackend/App<br/>Academic · MMS · Clinic · Media · AI"]
        CLR["📝 Clearance Service · clearance_backend"]
    end

    DB1[("Core DB")]
    DB2[("Clearance DB")]
    M[/"media/<br/>receipts · avatars · videos · attachments"/]
    AI[/"aiKnowledge.json<br/>AI assistant knowledge"/]

    UI --> GW
    GW --> CORE & CLR
    CORE --> DB1
    CLR --> DB2
    CORE & CLR --> M
    CORE --> AI
```

**Design principles**

- **Separate services per domain**: the Clearance Service owns its own models, API and database; MMS and Clinic are modules of the Core Campus Service and can be split into their own services as the platform grows.
- **Single sign-on**: the same JWT works across services; role checks are enforced server-side in each service.
- **Container-first**: every service and the frontend ships with a `Dockerfile`; `docker-compose.yml` runs the whole platform together.
- **Loose coupling**: services talk over REST instead of sharing databases.

---

## 🔄 Clearance Workflow

```mermaid
flowchart TD
    S(["🎓 Student submits form"]) --> P["⏳ Pending Dept.<br/>pending_department"]
    P --> D["✅ Approved Dept.<br/>approved_department"]
    D --> L["📚 Library"] --> C["🍽️ Cafeteria"] --> PS["🧠 Psychology"] --> SP["⚽ Sports"]
    SP --> CP["👮 Campus Police"] --> CO["🤝 Cooperation"] --> DOP["🎯 DOP"]
    DOP --> SA["🧑‍🤝‍🧑 Student Affairs"] --> DM["🏠 Dormitory"] --> R["🗃️ Registrar"]
    R --> OK(["🏆 Cleared by Registrar"])

    L -.->|"fines?"| PAY{{"💳 Payment + receipt"}}
    C -.->|"fines?"| PAY
    DM -.->|"fines?"| PAY

    P -. "reject" .-> X(["❌ REJECTED<br/>can_resubmit = True"])
    D -. "reject" .-> X
```

| Rule | Description |
|---|---|
| ❌ **Rejection** | At any stage a form can be rejected; the student may resubmit (`can_resubmit=True`). |
| 💳 **Payments** | Library, Cafeteria and Dormitory may require payment before approval. |
| 🔖 **Status codes** | Stored in `FormStatus` (see `clearance_app/models.py`). |

---

## 🛠️ Tech Stack

### 🐍 Backend (all services)
| Layer | Technology |
|---|---|
| Language | Python 3.12+ |
| Framework | Django + Django REST Framework |
| Auth | `djangorestframework-simplejwt` (JWT) + custom API-key authentication |
| Utilities | `django-cors-headers`, `django-filter`, `Pillow`, `python-decouple` |
| Database | SQLite (dev), PostgreSQL (production target) |
| Media storage | `media/` (gitignored) |
| Containerization | Docker, Docker Compose |

### ⚛️ Frontend (`unifed_frontend/`)
| Layer | Technology |
|---|---|
| Framework | React 18 + TypeScript |
| Build tool | Vite |
| UI | Ant Design, TailwindCSS, Lucide React |
| Charts | Recharts |
| Routing | React Router DOM |
| HTTP layer | `services/api.ts` (JWT) |
| State / theme | `context/ThemeContext.tsx`, `context/LanguageContext.tsx` |
| Linting | ESLint / Oxlint |

---

## 📁 Project Structure

```
unifedsamrt campus/
│
├── unifed/                          # Python virtual environment (local dev)
├── jaas-keys/                       # Live-session (JaaS) keys, never commit secrets
├── docker-compose.yml               # 🐳 Runs all services + frontend
├── README.md
│
├── unifed_frontend/                 # ⚛️ React + TypeScript frontend
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── components/
│   │   │   ├── mms/                 # 📦 Material Management System tabs
│   │   │   │   ├── AssetDisposalTab.tsx
│   │   │   │   ├── BarcodeTagPrintingTab.tsx
│   │   │   │   ├── CampusGatePassTab.tsx
│   │   │   │   ├── ChemicalSafetyTab.tsx
│   │   │   │   ├── DepartmentBudgetsTab.tsx
│   │   │   │   ├── InterStoreTransfersTab.tsx
│   │   │   │   ├── MaintenanceOrdersTab.tsx
│   │   │   │   ├── PhysicalAuditTab.tsx
│   │   │   │   ├── ProcurementOrdersTab.tsx
│   │   │   │   ├── PropertyReturnsTab.tsx
│   │   │   │   └── StockBinCardTab.tsx
│   │   │   ├── AdminDashboard.tsx
│   │   │   ├── AuditorDashboard.tsx
│   │   │   ├── CampusMediaBroadcast.tsx
│   │   │   ├── CampusNewsAdminModal.tsx
│   │   │   ├── CampusNewsTopBar.tsx
│   │   │   ├── DeanDashboard.tsx
│   │   │   ├── DepartmentHeadDashboard.tsx
│   │   │   ├── FinanceOfficerDashboard.tsx
│   │   │   ├── FloatingAIAssistant.tsx
│   │   │   ├── InstructorDashboard.tsx
│   │   │   ├── InstructorZoomManager.tsx
│   │   │   ├── LibraryStaffDashboard.tsx
│   │   │   ├── SmartCampusFacilities.tsx
│   │   │   ├── SmartClearancePortal.tsx
│   │   │   ├── StudentDashboard.tsx
│   │   │   ├── StudentZoomLearningHub.tsx
│   │   │   └── ZoomClassroomModal.tsx
│   │   ├── context/                 # ThemeContext, LanguageContext
│   │   ├── services/api.ts          # API client (JWT)
│   │   ├── App.tsx · main.tsx · types.ts
│   ├── .env · .gitignore · Dockerfile
│   ├── eslint.config.js · index.html · package.json
│   ├── tsconfig.json · tsconfig.app.json · tsconfig.node.json
│   ├── vite.config.ts
│   └── README.md
│
├── unifiedbackend/                  # 🧠 Core Campus Service (Django)
│   ├── App/                         # Main Django app (academic · MMS · clinic · media · AI)
│   │   ├── management/              # Custom management commands
│   │   ├── migrations/              # Database migrations
│   │   ├── __init__.py
│   │   ├── admin.py                 # Django admin registrations
│   │   ├── apps.py                  # App configuration
│   │   ├── models.py                # Database models
│   │   ├── permissions.py           # Role-based permission classes
│   │   ├── serializers.py           # DRF serializers
│   │   ├── tests.py                 # Backend tests
│   │   ├── urls.py                  # API routes
│   │   ├── utils.py                 # Helper functions
│   │   └── views.py                 # API views / business logic
│   ├── media/                       # User-uploaded files (gitignored)
│   ├── staticfiles/                 # Collected static files
│   ├── unifiedbackend/              # Django project package
│   │   ├── __init__.py
│   │   ├── asgi.py
│   │   ├── settings.py
│   │   ├── urls.py
│   │   └── wsgi.py
│   ├── .env                         # Secrets (gitignored)
│   ├── aiKnowledge.json             # Knowledge base for the AI assistant
│   ├── db.sqlite3                   # Local dev database (gitignored)
│   ├── Dockerfile
│   ├── manage.py
│   └── requirements.txt
│
└── clearance_backend/               # 📝 Clearance Service (Django), see structure below
```

<details>
<summary><b>📝 Clearance Service, <code>clearance_backend/</code></b></summary>

```
clearance_backend/
├── accounts/        # Users, auth, colleges, departments, buildings
├── admincsv/        # Valid-students CSV registry (+ management/commands/seed_data.py)
├── apikeys/         # API keys & key-based authentication (authentication.py)
├── chat/            # Chat rooms & messages
├── clearance_app/   # Clearance forms & workflow
├── payments/        # Payment methods, records, dues
├── config/          # Project settings (settings, urls, asgi, wsgi)
├── media/           # Receipts, avatars, attachments (gitignored)
├── staticfiles/     # Collected static files
├── .dockerignore · .env · .env.example
├── Dockerfile · entrypoint.sh
└── manage.py · requirements.txt
```

Each app follows the standard layout: `migrations/`, `admin.py`, `apps.py`, `models.py`, `serializers.py`, `tests.py`, `urls.py`, `views.py`.

</details>

---

## 🚀 Getting Started

### 📋 Prerequisites

| Requirement | Version |
|---|---|
| 🐍 Python | 3.12+ |
| 🟢 Node.js (npm) | 18+ |
| 🔧 Git | any recent version |
| 🐳 Docker & Compose | optional, recommended |
| 🐘 PostgreSQL | optional, for production |

### 1. Clone the repository
```bash
git clone https://github.com/yonana-sahile/unifed-smart-campus.git
cd "unifedsamrt campus"
```

### 2. Option A: run everything with Docker (recommended)
```bash
docker-compose up -d --build
```

### 3. Option B: run services manually

**Create a virtual environment (once)**
```bash
python -m venv unifed
source unifed/bin/activate          # Windows: unifed\Scripts\activate
```

**Core Campus Service** (port 8000; includes the MMS and Clinic modules)
```bash
cd unifiedbackend
pip install -r requirements.txt
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver 8000
```

**Clearance Service** (port 8001)
```bash
cd clearance_backend
pip install -r requirements.txt
cp .env.example .env
python manage.py migrate
python manage.py seed_data          # demo colleges, students and staff
python manage.py runserver 8001
```

**Frontend** (port 5173)
```bash
cd unifed_frontend
npm install
npm run dev
```

### 4. Open the app

| Service | URL |
|---|---|
| 🖥️ Frontend | http://localhost:5173 |
| 🧠 Core API | http://localhost:8000/api |
| 📝 Clearance API | http://localhost:8001/api |
| 🛡️ Django Admin | http://localhost:8000/admin |

> Ports are a suggested layout. Change them to match your `docker-compose.yml`, and update the frontend `.env` accordingly.

---

## 🔑 Environment Variables

<details>
<summary><b>🐍 Backend services, <code>.env</code></b></summary>

```env
SECRET_KEY=change-me-to-a-long-random-string
DEBUG=True
ALLOWED_HOSTS=localhost,127.0.0.1
CORS_ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3000
```

</details>

<details>
<summary><b>⚛️ Frontend, <code>unifed_frontend/.env</code></b></summary>

```env
VITE_CORE_API_URL=http://localhost:8000/api/
VITE_CLEARANCE_API_URL=http://localhost:8001/api/
```

</details>

> ⚠️ **Never commit `.env` files or `jaas-keys/`.** Only `.env.example` should be tracked.

---

## 📡 API Reference

All endpoints are prefixed with `/api/`. Protected endpoints require `Authorization: Bearer <access_token>`.

<details open>
<summary><b>🧠 Core Campus Service</b></summary>

Courses, grades, attendance, exams, media, news, Zoom sessions, facilities, bookings and audit logs. See `unifiedbackend/App/urls.py` for the exact routes.

</details>

<details>
<summary><b>🔐 Clearance: Auth & Users (<code>accounts</code>)</b></summary>

| Method | Endpoint | Auth | Description |
|:---:|---|:---:|---|
| `GET` | `/public/colleges` | 🌐 Public | List colleges |
| `GET` | `/public/departments` | 🌐 Public | List departments |
| `GET` | `/buildings` | 🌐 Public | List dormitory buildings |
| `POST` | `/verify-student-by-id` | 🌐 Public | Check student ID against CSV |
| `POST` | `/register` | 🌐 Public | Register new student |
| `POST` | `/login` | 🌐 Public | Login → JWT token |
| `GET` | `/me` | 🔒 JWT | Current user info |

</details>

<details>
<summary><b>📝 Clearance: Workflow (<code>clearance_app</code>)</b></summary>

| Method | Endpoint | Auth | Description |
|:---:|---|:---:|---|
| `GET` | `/student/dashboard` | 🎓 Student | Forms + notifications |
| `GET` | `/student/forms` | 🎓 Student | List my forms |
| `POST` | `/forms/submit` | 🎓 Student | Submit new clearance form |
| `GET` | `/forms` | 🔒 Any role | List forms (role-scoped) |
| `POST` | `/{role}/action/{id}` | 🧑‍💼 Staff | Approve or reject a form |

</details>

<details>
<summary><b>💳 Clearance: Payments (<code>payments</code>)</b></summary>

| Method | Endpoint | Auth | Description |
|:---:|---|:---:|---|
| `GET` | `/payment/methods` | 🌐 Public | Active payment methods |
| `POST` | `/payment/submit` | 🎓 Student | Upload receipt |
| `GET` | `/payment/pending` | 🧑‍💼 Staff | Pending verifications |
| `GET` | `/payment/verified` | 🧑‍💼 Staff | Verified payments |
| `GET` | `/dues` | 🔒 Any | Fines / dues for current user |

</details>

<details>
<summary><b>💬 Clearance: Chat (<code>chat</code>)</b></summary>

| Method | Endpoint | Auth | Description |
|:---:|---|:---:|---|
| `GET` | `/chat/rooms` | 🔒 JWT | My chat rooms |
| `GET` | `/chat/messages/{room_id}` | 🔒 JWT | Messages in a room |
| `POST` | `/chat/send` | 🔒 JWT | Send message |

</details>

<details>
<summary><b>🗂️ Clearance: Admin CSV (<code>admincsv</code>) & 🔑 API Keys (<code>apikeys</code>)</b></summary>

| Method | Endpoint | Auth | Description |
|:---:|---|:---:|---|
| `GET` / `POST` | `/admin/valid-students` | 🛡️ Admin | List / bulk-upload valid students |
| `GET` | `/admin/csv-statistics` | 🛡️ Admin | Registration stats |

The `apikeys` app provides API key management and key-based authentication. See `apikeys/urls.py` for the routes.

</details>

<details>
<summary><b>📦 Material Management (MMS module)</b></summary>

> Replace these with your actual routes from the MMS `urls.py`.

| Resource | Endpoint | Description |
|---|---|---|
| Procurement | `/mms/procurement-orders` | Purchase orders |
| Stock | `/mms/stock-bin-cards` | Item ledger |
| Transfers | `/mms/store-transfers` | Inter-store movements |
| Barcodes | `/mms/barcode-tags` | Asset tags |
| Audits | `/mms/physical-audits` | Stock-take records |
| Returns | `/mms/property-returns` | Returned property |
| Maintenance | `/mms/maintenance-orders` | Repair requests |
| Disposal | `/mms/asset-disposals` | Asset write-offs |
| Gate pass | `/mms/gate-passes` | Outgoing material permits |
| Chemicals | `/mms/chemicals` | Chemical safety register |
| Budgets | `/mms/department-budgets` | Grants and project budgets |

</details>

<details>
<summary><b>🏥 Clinic Management (module)</b></summary>

> Replace these with your actual routes from the clinic `urls.py`.

| Resource | Endpoint | Description |
|---|---|---|
| Patients | `/clinic/patients` | Patient registry |
| Visits | `/clinic/visits` | Consultations |
| Prescriptions | `/clinic/prescriptions` | Medicines prescribed |
| Pharmacy | `/clinic/medicines` | Medicine stock |
| Certificates | `/clinic/medical-certificates` | Issued medical documents |

</details>

---

## 🔐 Default Logins

After seeding the **Clearance Service** (`python manage.py seed_data`):

| Role | Username | Password |
|---|---|---|
| 🎓 Student | `AAA1234` | `student123` |
| 🏛️ Department Head | `depthead_se` | `staff123` |
| 📚 Librarian | `librarian_main` | `staff123` |
| 🍽️ Cafeteria | `cafeteria_main` | `staff123` |
| 🧠 Psychology | `psychology_main` | `staff123` |
| ⚽ Sport Master | `sportmaster_main` | `staff123` |
| 👮 Campus Police | `campuspolice_main` | `staff123` |
| 🤝 Cooperation | `cooperation_main` | `staff123` |
| 🎯 DOP Coordinator | `dop_main` | `staff123` |
| 🧑‍🤝‍🧑 Student Affairs | `studentaffairs_main` | `staff123` |
| 🏠 Dormitory | `dormitory_main` | `staff123` |
| 🗃️ Registrar | `registrar_main` | `staff123` |
| 🛡️ Admin | `admin_mau` | `staff123` |

Extra student IDs for testing: `STU001`, `STU002`, `STU003`, `STU004`, `2024CS001`.

> 🚨 **These are demo credentials. Change every password before deploying to production.**

---

## 🔒 Security Notes

- **Environment variables**: secrets live in `.env` files and are never committed.
- **Role-based access**: every dashboard maps to a server-enforced role via `permissions.py` in each service (13+ roles).
- **JWT & API keys**: stateless JWT login plus dedicated API-key authentication for integrations.
- **Medical data privacy**: clinic records are restricted to clinic roles.
- **Media isolation**: uploaded files are served from `media/` and excluded from version control.
- **Student verification**: registration is validated against the admin-uploaded CSV registry plus OTP.
- **Dev database**: `db.sqlite3` is for development only; use PostgreSQL in production.

---

## 🧪 Testing

```bash
# Backend (run inside each service folder)
python manage.py test

# Frontend
cd unifed_frontend
npm run lint
```

---

## 🛠️ Troubleshooting

<details>
<summary><code>ModuleNotFoundError: No module named 'decouple'</code></summary>

Activate your venv, then `pip install python-decouple`.

</details>

<details>
<summary><code>which python</code> points to Anaconda instead of the venv</summary>

```bash
deactivate
rm -rf venv
/usr/bin/python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

</details>

<details>
<summary><code>models.E006: The field 'student_id' clashes with the field 'student'</code></summary>

Django reserves `student_id` for the FK column. The CharField was renamed to `student_number` in `PaymentRecord` and `ChatRoom`; serializers re-expose it as `student_id`, so the frontend API is unchanged.

</details>

<details>
<summary><code>Vite: Failed to resolve import "react-router-dom"</code></summary>

```bash
cd unifed_frontend
npm install react-router-dom antd @ant-design/icons
```

</details>

<details>
<summary>🌐 CORS errors in the browser</summary>

Make sure `CORS_ALLOWED_ORIGINS` in each service's `.env` includes your frontend URL (e.g. `http://localhost:5173`), then restart that service.

</details>

<details>
<summary><code>python manage.py seed_data</code> → "Unknown command"</summary>

```bash
mkdir -p admincsv/management/commands
touch admincsv/management/__init__.py
touch admincsv/management/commands/__init__.py
# then add seed_data.py
```

</details>

<details>
<summary>🔌 Port already in use</summary>

```bash
python manage.py runserver 8010
npm run dev -- --port 5174
```

Update the frontend API URLs and `CORS_ALLOWED_ORIGINS` if you change ports.

</details>

---

## 🗺️ Roadmap

- [x] Role-based dashboards for 9+ user types
- [x] Course catalog, grades, attendance, online exams
- [x] Live code-based attendance check-in
- [x] Campus media broadcast and news ticker
- [x] Zoom-style live teaching
- [x] Floating AI assistant
- [x] **Digital graduation clearance (12 departments)**
- [x] **Payment receipt upload and verification**
- [x] **Clearance certificate, graduation dossier and public verification**
- [x] **CSV-based student registry and API-key portal**
- [x] **Material Management System (procurement, stock, assets, gate pass, audits)**
- [x] **Clinic Management System**
- [x] Dormitory blocks, rooms, allocations and maintenance
- [x] English + Amharic support
- [x] Docker Compose deployment
- [ ] Real Zoom SDK integration
- [ ] WebSocket-based real-time chat
- [ ] PostgreSQL production database
- [ ] Email / SMS notifications
- [ ] API gateway in front of all services
- [ ] Mobile app (React Native)
- [ ] CI/CD pipeline (GitHub Actions)
- [ ] Automated test suite coverage

---

## 🤝 Contributing

1. 🍴 Fork the repository
2. 🌿 Create a feature branch: `git checkout -b feat/your-feature`
3. 💾 Commit using Conventional Commits: `git commit -m "feat(mms): short description"`
4. 📤 Push: `git push origin feat/your-feature`
5. 🔀 Open a Pull Request

**Commit types:** `feat` · `fix` · `chore` · `docs` · `style` · `refactor` · `test`
**Scopes:** `api` · `auth` · `clearance` · `mms` · `clinic` · `zoom` · `media` · `student` · `instructor` · `dashboard` · `docker`

---

## 📄 License

Developed for **Mekdela Amba University** as part of its digital transformation initiative.
© 2026 Mekdela Amba University. All rights reserved.

---

## 👨‍💻 Authors

**Yonas Sahile**, Full-stack developer

[![GitHub](https://img.shields.io/badge/GitHub-@yonana--sahile-181717?style=for-the-badge&logo=github)](https://github.com/yonana-sahile)

## 🙏 Acknowledgements

- 🏫 Mekdela Amba University, Department of Software Engineering
- 🇪🇹 Federal Democratic Republic of Ethiopia, Ministry of Education (Cost Sharing Proclamation No. 650/2009)
- ❤️ The Django & React open-source communities

---

<div align="center">

Built with ❤️ for Mekdela Amba University

*"Veritas, Scientia et Virtus"*
*Truth, Knowledge, and Excellence*

</div>
