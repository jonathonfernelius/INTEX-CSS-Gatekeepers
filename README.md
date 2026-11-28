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

## AWS environment

[Live placeholder](http://intex-dev.eba-g27j5zpr.us-east-1.elasticbeanstalk.com/) · [Health check](http://intex-dev.eba-g27j5zpr.us-east-1.elasticbeanstalk.com/health)

INTEX uses the `intex` application and the single-instance `intex-dev`
environment in `us-east-1`, with Node.js 24 on Amazon Linux 2023. The
default VPC hosts one `t3.micro`, an 8 GB `gp3` root volume, and a public IPv4
address. S3 stores deployment bundles privately. GitHub Actions assumes the
`intex-github-deploy` role through OIDC from `main`. The application uses
`PORT`, which Elastic Beanstalk sets.

At published on-demand rates, the instance, volume, and public IPv4 total
about $0.39 per day or $2.73 per week before credits, plus S3 and any billable
traffic. These baseline charges continue while the environment is idle. The
account budget is an alert, and the recipient needs to verify their email.

The initial placeholder is serving. GitHub OIDC and bundle upload succeeded,
but the Beanstalk version update is blocked because AWS asks for ownership
control permissions on the shared regional storage bucket. The deployment
role has no permission to change that bucket. Resolve this before using
this PR to test deployment on merge.

## After presentations

1. In Elastic Beanstalk, select the N. Virginia region and terminate only
   `intex-dev`. Wait for termination, then check that its EC2 instance, root
   volume, and public IPv4 allocation are gone.
2. For permanent cleanup, remove the `intex` application and its versions.
   Empty and delete only the private S3 bucket named by `EB_ARTIFACT_BUCKET`.
   Leave any shared Elastic Beanstalk bucket alone.
3. Remove the INTEX Actions repository variables and the dedicated IAM roles
   `intex-github-deploy`, `intex-eb-service`, and `intex-eb-instance`.
   Remove the matching instance profile first. Keep the account-wide GitHub
   OIDC provider if another role uses it.
4. Leave CougarCalc resources alone. Check AWS Billing after charges refresh
   to verify that INTEX baseline usage has stopped.

## When project requirements arrive

Replace the placeholder and adjust the source bundle in the workflow to
include all tracked runtime files the app needs. Update the smoke test for
the real application and preserve the health endpoint. If PostgreSQL is
required, plan a private RDS deployment and limit database access to the
application security group. Store credentials in Secrets Manager and grant
the runtime role access to just that secret. Keep schema migrations,
dataset imports, authentication, and production configuration for the
requirements-driven implementation.
