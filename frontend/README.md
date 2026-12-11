# Frontend development

The browser workspace uses React, TypeScript, and Vite. Install locked dependencies per the [root setup guide](../README.md#getting-started).

Run each command from the repository root in a separate terminal for frontend development.

~~~sh
npm --prefix backend run dev
npm --prefix frontend start
~~~

Open [Vite on localhost](http://localhost:3000). The development client defaults to the backend at `http://127.0.0.1:3001`. For a production build, leave `REACT_APP_BACKEND_URL` unset so the client uses the origin that serves it.

Run `npm --prefix frontend test` for Vitest and `npm --prefix frontend run build` to type-check and emit `frontend/build`. The backend serves that directory in the same-origin setup. [Third-party notices](THIRD_PARTY_NOTICES.md)
