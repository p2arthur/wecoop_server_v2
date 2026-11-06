# WeCoop API

A NestJS backend for the WeCoop social application, with feed, user, file, analytics, and Algorand-related integration modules.

The code combines database-backed application data with blockchain-facing services. It is a historical backend snapshot; running it requires its database schema and external service configuration in addition to the frontend.

## Start reading

- [`src/main.ts`](src/main.ts)
- [`prisma/schema.prisma`](prisma/schema.prisma)
- [`test/`](test/)

## Development

Use Node.js and npm compatible with the versions recorded in the package manifest and lockfile. Each package is installed from its own directory.

From the repository root:

```sh
npm ci
npm run start:dev
```

Additional scripts in this package: `npm run build`, `npm test`.

The commands above start individual packages. Full-stack and microfrontend projects need their dependent services or remotes running as well.

## Configuration

The source reads `ALGOD_PORT`, `ALGOD_SERVER`, `ALGOD_TOKEN`, `ORANGE_DISTRIBUTOR_MAINNET`, `ORANGE_MINER_ADDRESS`, `ORANGE_MINER_APP_ID`, `WECOOP_CRUST_FACTORY_ADDRESS`, `WECOOP_CRUST_FACTORY_SECRET`, `WECOOP_NOTIFICATIONS_SECRET_KEY`, `WECOOP_NOTIFICATION_WALLET_ADDRESS`, `WECOOP_POLL_APP_ID`. Supply environment-specific values locally. Browser-exposed settings such as `VITE_` and `NEXT_PUBLIC_` variables are public configuration, not a place for private credentials.
