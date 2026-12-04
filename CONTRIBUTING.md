# Contributing

## Workflow

Tests live next to code. Follow TDD: a failing test first, then the minimal
fix. Before a pull request run `npx tsc --noEmit`, `npm run lint` and the
relevant `npx vitest run` files. See AGENTS.md for conventions.

## Developer Certificate of Origin (DCO)

Every commit must carry a sign-off line that certifies the
[Developer Certificate of Origin](https://developercertificate.org/):

```text
Signed-off-by: Your Name <you@example.com>
```

Add it with `git commit -s`. Pull requests with unsigned commits are not merged.
Fix a missed sign-off with `git commit --amend -s` or `git rebase --signoff`.

## Licensing of contributions

Code outside `ee/` is contributed under the Apache License, Version 2.0 in
`LICENSE`: under its section 5, a contribution you submit is licensed on the
same terms, with no additional terms or conditions.
Contributions to `ee/` are accepted under the HexProcure Commercial Licence in
`ee/LICENSE`. By sending a contribution to `ee/` you confirm you have the right
to grant the rights in section 6 of `ee/LICENSE`.
