# Contributing to Screentest

Thanks for helping. Screentest holds recordings of people applying for jobs. Changes that keep those private, deletable and seen only by the hiring team are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install: Screentest uses only what comes with Node.

```bash
npm run dev     # the app at http://localhost:8080
npm test        # run the tests
```

How it fits together:

| Path | What it does |
| --- | --- |
| `src/store.js` | Interviews, candidates and ratings, kept as JSON files. |
| `src/media.js` | Where recordings live: a folder on your server, or an S3-compatible bucket. |
| `src/s3.js` | A small S3 client: signs requests to S3, R2, B2, MinIO and others. No SDK. |
| `src/handler.js` | The HTTP routes: the hiring team's pages behind a password, and each candidate's private link. |
| `src/retention.js` | Deletes recordings after the number of days you choose. |
| `site/app/` | The hiring team's pages: interviews, invites, watching and rating. |
| `site/take/` | The candidate's page: camera check, questions, recording and upload. |
| `test/` | Tests using Node's built-in test runner. They never call a real bucket. |

## Guidelines

- **Candidates come first.** They see what is recorded, who will watch it and when it will be deleted, before the camera turns on.
- **Recordings stay private.** Only the hiring team, signed in, can play them. Candidate links are long and random, and stop working once the interview is done.
- **Delete means delete.** Removing a candidate removes their recordings from storage too.
- **No dependencies.** The server uses only Node; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
