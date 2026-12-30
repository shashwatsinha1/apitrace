# ApiDeck dashboard frontend

React, TypeScript, Vite, Tailwind CSS v4, React Router, Radix primitives and Lucide icons for the ApiDeck frontend.

## Run locally

```sh
npm install
npm run start:server # from the repository root, with .env configured
npm run dev
```

Copy `.env.example` to `.env` if needed. Vite proxies `/v1` to `VITE_API_PROXY_TARGET` (default `http://127.0.0.1:4000`) so browser requests stay same-origin during development. Set `VITE_API_BASE_URL` to the API's same-origin base path or an absolute URL. Absolute cross-origin URLs require the deployed API to allow the frontend origin.

Authentication uses the existing `/v1/auth` endpoints. Signup creates an account and returns the user; then sign in to receive a 15-minute bearer token. The token is kept in `sessionStorage` for the current tab and validated with `/v1/auth/me` after a refresh. Signing out clears it locally because the backend has no logout or refresh-token endpoint. Dashboard project and monitoring content remains illustrative; it lives in `src/mocks/dashboard-preview.ts` and is not backend data.

## Verify

```sh
npm run build
npm run lint
npm test
```

The production output is written to `dist/`.
