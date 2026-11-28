# INTEX deployment placeholder

This Node.js page is temporary until the team receives the project requirements.
It serves the placeholder at `/` and a JSON health check at `/health`.

## Run locally

Use Node.js 24. Run `npm ci` and `npm start`, then open
<http://localhost:3000>. To use a different port, run `PORT=8080 npm start`.
You can also copy `.env.example` to `.env` and run `node --env-file=.env server.js`.

## Team workflow

Start from the latest `main` with `git switch main` and `git pull --ff-only`.
Create a feature branch with `git switch -c your-feature`, then push it and
open a pull request. If your branch conflicts with `main`, run `git fetch origin`
and `git merge origin/main` from the feature branch. Resolve the marked files,
stage them, and commit the merge before pushing again.

## Deployment

GitHub Actions validates pushes to `main`. The workflow also supports manual
runs from `main`. Deployment requires an approved Elastic Beanstalk environment
and a dedicated AWS role that trusts this repository's `main` branch through
GitHub OIDC. Then set these GitHub Actions repository variables.

| Variable | Value |
| --- | --- |
| `AWS_REGION` | Region containing the Elastic Beanstalk environment |
| `AWS_DEPLOY_ROLE_ARN` | Dedicated GitHub OIDC deployment role |
| `EB_APPLICATION` | Elastic Beanstalk application name |
| `EB_ENVIRONMENT` | Elastic Beanstalk environment name |
| `EB_ARTIFACT_BUCKET` | S3 bucket in the same region for application bundles |

Until these are set, the workflow runs validation only. Once deployed, open the
environment URL in Elastic Beanstalk and check its `/health` endpoint. If a
deployment fails, check the Actions run and the Elastic Beanstalk Events page.
