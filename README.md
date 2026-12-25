# Restaurant Reservation System

[![Tests](https://github.com/abhilashstack-00/Project-Restaurant_Reservation_System/actions/workflows/tests.yml/badge.svg)](https://github.com/abhilashstack-00/Project-Restaurant_Reservation_System/actions/workflows/tests.yml)

A restaurant table booking app built with the MERN stack (MongoDB, Express, React, Node.js). Customers book a table for a date and time slot; admins see and manage every booking. Login uses JWT, and each user is either a customer or an admin.

The main part of the project is table allocation: each party gets the smallest free table that fits, and two people can't end up with the same table at the same time, even if they book at the same moment.

Live demo: https://abhilashstack-00.github.io/Project-Restaurant_Reservation_System/ (the server sleeps when nobody is using it, so the first login or sign-up can take up to a minute)

| A customer books a table | The admin sees every booking |
|---|---|
| ![The booking form after a booking, saying "Booked! Table #1 (2 seats)"](docs/booking.webp) | ![The admin page with a table of bookings, and buttons to cancel or complete each one](docs/admin.webp) |

Three parties of 2 booked 19:00 here (with made-up names). The first two got the 2-seat tables, and the third got the next size up.

**Sections:** [How the code is organised](#how-the-code-is-organised) · [Setup](#setup) · [How a table gets assigned](#how-a-table-gets-assigned) · [Customers and admins](#customers-and-admins) · [API](#api) · [Tests](#tests) · [Assumptions](#assumptions) · [What I'd add next](#what-id-add-next)

## How the code is organised

```
restaurant-reservation-system/
├── backend/
│   ├── config/db.js              MongoDB connection
│   ├── models/                   Mongoose schemas (User, Table, Reservation)
│   ├── controllers/              Read the request, send the response
│   ├── services/                 Business logic (table allocation)
│   ├── routes/                   Express routers
│   ├── middleware/               Auth, role checks, error handling
│   ├── utils/                    Token generation, custom errors, seed script
│   └── server.js                 App entry point
└── frontend/
    └── src/
        ├── pages/                One component per page
        ├── components/           Shared pieces (Navbar, ProtectedRoute, table)
        ├── services/             Axios API calls
        └── context/              AuthContext (who's logged in)
```

The backend is split into three layers. Controllers read the request and send the response. Services hold the business rules, mainly the allocation logic. Models define the schema and the database-level rules. Keeping the allocation in a service means it doesn't depend on Express, so it can be reused or tested on its own.

## Setup

### You'll need

- Node.js 18 or newer
- A MongoDB connection string (a local `mongod` or MongoDB Atlas). In development you can skip this: if `MONGO_URI` isn't set, the backend starts an in-memory MongoDB instead.

### Backend

```bash
cd backend
npm install
cp .env.example .env
# put your MONGO_URI and JWT_SECRET in .env
npm run seed      # adds the 10 starting tables
npm run dev       # runs on http://localhost:5000
```

The server also adds the starting tables by itself when it starts and finds none, so `npm run seed` is only needed if you want to reset them.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env
# change .env if your API isn't on localhost:5000
npm start         # runs on http://localhost:3000
```

### First run

1. Register at `/register`. That gives you a `customer` account.
2. For an `admin` account, register normally and then change that user's `role` field to `"admin"` in MongoDB. That's the only way to make an admin: sign-up always creates a customer and ignores any `role` sent with it, so nobody can make themselves an admin through the API.

### Deployment

The backend runs on Render and the frontend on GitHub Pages.

#### Backend on Render

1. Create a Render Web Service from this repo, or import it and let Render pick up [render.yaml](render.yaml).
2. If you set it up by hand, use `backend` as the service root.
3. Settings:
   - Build command: `npm install`
   - Start command: `npm start`
   - Node version: 18 or newer
4. Environment variables:
   - `NODE_ENV=production`
   - `MONGO_URI=<your MongoDB Atlas connection string>`
   - `JWT_SECRET=<a long random secret>`
   - `CLIENT_URL=<your GitHub Pages URL>`
5. Deploy, then check that the API answers on `/`.

#### Frontend on GitHub Pages

1. Check that `frontend/package.json` has `"homepage": "."` and that the app uses `HashRouter`.
2. Set the API URL before building, because GitHub Pages only serves static files:
   - PowerShell: `$env:REACT_APP_API_URL='https://your-render-service.onrender.com/api'`
3. From the `frontend` folder:
   - Install once: `npm install`
   - Deploy: `npm run deploy`
4. In the repo's settings on GitHub, turn on GitHub Pages from the `gh-pages` branch.
5. Once the site is live, copy its URL into Render as `CLIENT_URL`.

#### MongoDB Atlas

1. Create an Atlas cluster and a database user.
2. Copy the connection string into `MONGO_URI`.
3. Allow connections from Render's outbound IPs. Allowing everything (`0.0.0.0/0`) is fine while testing, but not after.

#### Before going live

- Use a strong, unique `JWT_SECRET`.
- `CLIENT_URL` should be the GitHub Pages URL, not localhost.
- `REACT_APP_API_URL` should be the Render API, not localhost.
- Don't rely on the in-memory MongoDB. In production the server refuses to start without `MONGO_URI`.

## How a table gets assigned

When a customer asks for a table for a `date`, a `timeSlot` and a number of `guests`:

1. **Find tables that fit.** Take every active table with `capacity >= guests`, smallest first. A party of 2 shouldn't take a 6-seat table while the 2-seat tables are empty.
2. **Check each one.** Look for an existing reservation with `status: "booked"` for that `table`, `date` and `timeSlot`.
3. **Book the first free one** and save the reservation.
4. **If none are free**, reply with `"No tables available for the selected date and time."` (HTTP 409).

### Stopping double bookings

Two customers can pass the availability check at the same moment for the same table and slot. To stop that, the `Reservation` schema has a **partial unique index**:

```js
reservationSchema.index(
  { table: 1, date: 1, timeSlot: 1 },
  { unique: true, partialFilterExpression: { status: 'booked' } }
);
```

So MongoDB itself refuses a second `booked` reservation for the same table, date and slot, whatever the app code does. If two requests arrive together, the second `create()` fails with a duplicate key error (code `11000`). The service catches that and tries the next table that fits, so the customer still gets a table if there is one.

## Customers and admins

There are two roles, `customer` and `admin`, and the role is stored in the JWT.

| Action                           | Customer | Admin |
|----------------------------------|:--------:|:-----:|
| Register / log in                | Yes      | Yes   |
| Make a reservation               | Yes      | No    |
| See their own reservations       | Yes      | No    |
| Cancel their own reservation     | Yes      | Yes   |
| See all reservations             | No       | Yes   |
| Filter reservations by date      | No       | Yes   |
| Change any reservation           | No       | Yes   |
| Cancel any reservation           | No       | Yes   |

Two middlewares enforce this. `authMiddleware` checks the JWT and puts the user on `req.user`, and `roleMiddleware` checks `req.user.role` against the roles each route allows. The cancel route is shared, so for customers the controller also checks that the reservation is theirs.

## API

Every route starts with `/api`.

### Auth (no login needed)

| Method | Endpoint         | Body                          |
|--------|------------------|-------------------------------|
| POST   | `/auth/register` | `{ name, email, password }`   |
| POST   | `/auth/login`    | `{ email, password }`         |

### Tables (logged in)

| Method | Endpoint  | What it does     |
|--------|-----------|------------------|
| GET    | `/tables` | List all tables  |

### Customer (logged in as a customer)

| Method | Endpoint                         | Body or query                  |
|--------|----------------------------------|--------------------------------|
| POST   | `/reservations`                  | `{ date, timeSlot, guests }`   |
| GET    | `/reservations/my-reservations`  | none                           |
| DELETE | `/reservations/:id`              | none (cancels your own)        |

### Admin (logged in as an admin)

| Method | Endpoint             | Body or query                              |
|--------|----------------------|--------------------------------------------|
| GET    | `/reservations`      | `?date=YYYY-MM-DD` (optional filter)       |
| PUT    | `/reservations/:id`  | `{ date?, timeSlot?, guests?, status? }`   |
| DELETE | `/reservations/:id`  | none (cancels any)                         |

Every response looks like `{ success, data }` or `{ success, message }`.

## Tests

```bash
cd backend
npm test
```

The 8 tests use Node's built-in test runner and a temporary in-memory MongoDB, so they never touch your own database. They cover how tables are chosen, cancelling, and who may see or cancel what.

The main one has 15 people book the same slot at the same moment. There are 10 tables, so exactly 10 get one, no table is used twice, and the other 5 are told that the slot is full. With the unique index in `Reservation.js` turned off, all 15 get a table and the test fails.

## Assumptions

- Bookings use seven fixed one-hour slots (12:00 to 15:00 and 18:00 to 22:00, see `TIME_SLOTS` in `Reservation.js`) instead of any time the customer types. That keeps the double-booking check simple.
- `date` is saved as a plain `YYYY-MM-DD` string, not a `Date` object, so time zones can't make "the same day" mean different things on the client and the server.
- Cancelling sets `status: "cancelled"` instead of deleting the reservation, so the admin can still see the history.
- There's no payment or deposit. The app only handles which table you get, not billing.
- Table sizes are set by the seed script. There's no API yet for adding or editing tables.

## What I'd add next

- Admin routes to add, edit or switch off tables without touching the seed script.
- Email or SMS confirmation when someone books or cancels.
- A waitlist when every table is taken, instead of just saying no.
- Pagination and search on the admin's reservation list.
- Refresh tokens instead of one JWT that lasts 7 days.
