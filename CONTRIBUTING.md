# Contributing to La Forge

Thanks for helping. La Forge is open source under the Apache License 2.0, and contributions are welcome: bug reports, fixes, features, docs and themes.

## Before you start

- **Bugs and small fixes:** open a pull request, or an issue first if you're not sure.
- **Bigger changes:** open an issue describing the idea before writing a lot of code, so we can agree on the approach.
- Be kind: this project follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Sign your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org/) instead of a contributor licence agreement. You keep the copyright in what you write; signing off says you have the right to contribute it under the project's licence. Add a sign-off line to each commit:

```bash
git commit -s -m "Fix the address bar losing focus"
```

That adds `Signed-off-by: Your Name <you@example.com>`.

## Pull requests

- One concern per pull request, with a short, imperative title ("Fix…", "Add…").
- Say why in the description, what you checked, and anything you didn't verify.
- Tests pass (`npm test`, and `npx playwright test` for anything the browser shows).
- Never include secrets or API keys.

## Security

Found a vulnerability? Please report it privately: see [SECURITY.md](SECURITY.md).
