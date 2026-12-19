<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/screentest-logo-on-dark.svg">
    <img src="assets/brand/screentest-logo.svg" alt="Screentest" width="300">
  </picture>
</p>

<p align="center"><b>Skip the first round of phone screens.</b><br>One-way video interviews you host yourself. Candidates answer your questions on camera, in their own time; you watch, rate and shortlist. The recordings stay on your server or in your own storage bucket.</p>

<p align="center">
  <a href="#install-it"><b>Install it</b></a> ·
  <a href="https://amancollective.github.io/screentest/take/#demo">Try the candidate side</a> ·
  <a href="#candidates-and-their-recordings">Candidates and their recordings</a> ·
  <a href="https://amancollective.github.io/screentest/">Website</a>
</p>

![The hiring team's page: a candidate's two recorded answers side by side, star ratings, notes, and Shortlist and Not a fit buttons.](docs/example.png)

## What it does

A first-round phone screen takes 30 minutes of your day for a few minutes of signal. Screentest gives you the same signal in the time it takes to watch the answers, at whatever hour suits you.

- **You write the questions.** Up to 10, each with thinking time and a time limit, and choose whether candidates can record an answer again.
- **Each candidate gets a private link.** They open it in Chrome, Edge, Firefox or Safari, on a laptop or a phone. Nothing to install, no account to make.
- **They see the question, think, and record.** One question at a time, with a countdown. They can watch each answer back before sending it.
- **You watch, rate and decide.** Give each answer one to five stars, add notes, and mark the candidate shortlisted or not a fit.
- **The recordings stay yours.** On your own server, or in an S3-compatible bucket you own, and deleted after 90 days (or the number you choose).

[Try the candidate side](https://amancollective.github.io/screentest/take/#demo) with made-up questions. It uses your camera, but nothing is uploaded.

## How it works

1. **Create an interview.** Open Screentest, click **New interview**, give it a title (usually the job title), and write your questions.
2. **Invite candidates.** Type a candidate's name and click **Create link**. Copy the link and send it to them yourself, by email or however you usually reach them.
3. **They record.** Before the camera turns on, they see how many questions there are, how long it takes, who will watch, and when the recordings are deleted, and they tick a box to agree.
4. **You review.** Finished candidates show up in the list. Click **Watch**, rate each answer, add notes and decide.

Each link works for one candidate and stops working once they've sent their answers. You can close an interview to stop anyone new from starting it.

## Install it

Screentest is a small Node app with no dependencies. You need a server that's always on, because candidates record whenever suits them. Pick one way:

### On Render

1. Fork this repository on GitHub.
2. In [Render](https://render.com), click **New**, then **Blueprint**, and pick your fork. Render reads `render.yaml` and sets everything up, with a 10 GB disk for recordings. The disk needs a paid plan; on the free plan everything would be lost each time the app restarts.
3. When it's running, open your app's address. The password is the `SCREENTEST_PASSWORD` value Render made for you, under **Environment**. Any user name works.
4. Set `SCREENTEST_COMPANY` to your company's name, so candidates know who they're recording for.

### With Docker

```bash
docker build -t screentest .
docker run -d -p 8080:8080 -v screentest-data:/data \
  -e SCREENTEST_PASSWORD=choose-a-long-password \
  -e SCREENTEST_COMPANY="Your company" \
  screentest
```

Put it behind HTTPS (for example with Caddy or your host's load balancer). **Browsers only let pages use the camera over HTTPS**, so candidates can't record on a plain `http://` address, except on your own computer.

### On your own computer, to try it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/amancollective/screentest.git
cd screentest
npm run dev      # open http://localhost:8080
```

### Settings

| Setting | What it does |
| --- | --- |
| `SCREENTEST_PASSWORD` | The hiring team's password. Without it, the team pages only open on the computer running Screentest. |
| `SCREENTEST_COMPANY` | Your company's name, shown to candidates. |
| `SCREENTEST_KEEP_DAYS` | Days to keep recordings after a candidate finishes. 90 if not set. |
| `SCREENTEST_DATA_DIR` | Where interviews, candidates and recordings are kept. `./data` if not set. |
| `SCREENTEST_TRUST_PROXY` | Set to `1` behind a proxy such as Render's, so Screentest sees the real visitor. |
| `HOST`, `PORT` | Where to listen. `127.0.0.1:8080` if not set; use `HOST=0.0.0.0` on a server. |

### Keeping recordings in your own bucket

By default, recordings are saved in the data folder. To keep them in an S3-compatible bucket instead (Amazon S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO and others), create a **private** bucket and a key that can read, write and delete in it, then set:

| Setting | Example |
| --- | --- |
| `S3_BUCKET` | `hiring-recordings` |
| `S3_ENDPOINT` | `https://s3.eu-west-1.amazonaws.com`, or `https://<account id>.r2.cloudflarestorage.com` for R2 |
| `S3_REGION` | `eu-west-1`. For R2, leave it out. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | The bucket key. |

Recordings go through Screentest on their way in and out, so the bucket never needs to be public and needs no special settings.

## Candidates and their recordings

Video interviews are personal data, and in many places hiring decisions have rules attached. Screentest is built to make doing the right thing easy:

- **Candidates are told** what's recorded, who will watch and when it's deleted, and agree before the camera turns on.
- **Only your team** can play recordings, after signing in. Candidate links are long and random, and the secret part never reaches server logs.
- **Recordings are deleted** after the number of days you set. Names, ratings and notes stay, so you keep your hiring record.
- **Delete a candidate** and their recordings, ratings and notes go at once.

You're responsible for how you use it: check what your local rules say about recording candidates and keeping their data, and tell candidates how to ask for their data to be deleted. Use the same questions and the same scoring for everyone applying for a role.

## Limits

- **No emails.** Screentest makes the link; you send it. That keeps it simple and keeps candidates' details off yet another service.
- **One hiring team, one password.** Everyone on the team signs in with the same password.
- **Browsers record differently.** Chrome, Edge and Firefox record WebM video; Safari records MP4. Every current browser plays both.

## Making changes

```bash
npm test     # tests run the server with made-up uploads, and never call a real bucket
```

The server is `server.mjs`; storage is in `src/media.js` and `src/s3.js`; the pages are in `site/`.

## Want help?

Screentest is made by **Aman Dudeja**. If you'd like it set up for your hiring, or a screening process built around your roles, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Screentest is released under the [GNU Affero General Public License v3.0](LICENSE). You can use it, change it and run it for your company for free. If you offer a changed version to other people over a network, for example as a hosted service, you must share your changes under the same licence. We chose AGPL so improvements to a tool that holds candidates' data stay open for everyone to check.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The example people are made up. The Screentest name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
