# FINPERZ ERP

ERP de código abierto (AGPL-3.0). La primera versión apunta a cerrar un mes completo de una cafetería monotributista dentro de FINPERZ, sin planillas. El repositorio tiene la base técnica para empezar la fase 1.

## Probalo desde un clon nuevo

Necesitás Git, Node.js 24 con Corepack y Docker en ejecución. Corepack usa la versión de pnpm fijada en `package.json`. La instalación y el primer arranque descargan dependencias e imágenes.

Desde la raíz del clon, corré:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm db:start
pnpm test
pnpm db:stop
```

`pnpm db:start` levanta el Postgres local de Supabase. Dejá libre el puerto 54322. Las pruebas usan `127.0.0.1:54322` y datos inventados como «Café Ejemplo». Si ya tenés un Postgres de prueba local en otro puerto, podés configurar `FINPERZ_TEST_DATABASE_URL` con su URL de loopback.

Para correr las mismas verificaciones que GitHub Actions, mantené la base de prueba levantada mientras corrés:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm test:garantias` corre por separado la prueba de dependencias. Las pruebas contables se incorporan con las fichas que implementan cada garantía.

Leé [AGENTS.md](AGENTS.md) para ver la estructura, las reglas de dependencias y cómo entregar un cambio.
