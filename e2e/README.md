# E2E tests

| Folder | Playwright project | Needs |
|---|---|---|
| `tests/` | `local` (`yarn test:e2e`) | The dev server |
| `cloud/` | `cloud` (`yarn test:e2e:cloud`) | The self-hosted stack, directly or through the dev server |

Setup, conventions and the stack are described in [docs/development.md](../docs/development.md#tests).
