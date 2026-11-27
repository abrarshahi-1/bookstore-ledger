# Project Rules

1. **Git executable**: Always use `C:\Users\abrar.DESKTOP-SHPOENQ\AppData\Local\GitHubDesktop\app-3.6.11\resources\app\git\cmd\git.exe` for `git` commands, since `git` is not in the default `PATH`.
2. **Pre-push verification**: Before pushing code changes to GitHub, verify `wrangler.toml` and test locally with `npx wrangler pages dev` (without `--d1=DB`, so it uses `wrangler.toml`'s D1 binding).
