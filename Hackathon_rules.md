# Hackathon requirements and submission checklist

Updated 30 November 2026 against the build/submission screenshots supplied by the team. The official event dashboard remains authoritative. This replaces the earlier draft checklist; a mandatory Wispr API integration was not stated in the supplied build requirements. The prototype currently uses Sarvam.

## GitHub and startup

- [x] Public repository: https://github.com/AdithyanandanArun/CommonGround
- [x] `docker-compose.yml` builds and starts the app with `docker compose up --build`.
- [x] Published app port: `3000:3000`, showing Common Ground rather than a default server page.
- [x] Starts without secret keys and without a `.env`. Clean Docker startup, signup, prepared demo and decisions were verified.
- [x] Key-dependent speech recognition clearly says that a configured Sarvam API key is required. Typed participation and existing fallback behaviour remain available.
- [x] `.env.example` contains placeholder configuration, not credentials.
- [ ] Team confirms the requirement for about 300+ lines of its own hackathon work. File size or a test count alone does not certify authorship/timing.
- [ ] A teammate downloads the latest clean clone and runs Docker independently before submission.

## YouTube demo

- [x] Final video prepared: [Common_Ground_Launch_v2.mp4](submission/Common_Ground_Launch_v2.mp4), 2:55, 1080p.
- [x] Current navy-blue/warm-white theme, complete app captures, hosted preview link and explicit planned-call status.
- [x] [Upload description and music attribution](submission/Common_Ground_Launch_v2_description.txt) and [thumbnail](submission/Common_Ground_Launch_v2_Thumbnail.jpg) prepared.
- [ ] Upload to YouTube as public or unlisted and check the resulting video/link. A repository MP4 is not a substitute for the required YouTube link.

## Pitch deck PDF

- [x] Final [Common_Ground_Pitch_Deck_v2.pdf](submission/Common_Ground_Pitch_Deck_v2.pdf), 13 pages, selectable text and clickable sources.
- [x] Problem and solution: implemented decision loop first; two-way phone participation labelled as in development.
- [x] Who it is for and how many: general everyday coordination audience, concrete scenarios and a bottom-up estimate with sourced inputs and labelled assumptions.
- [x] What it depends on: current speech/AI models, provider alternatives, outages and an illustrative per-group API cost scenario.
- [x] Launch plan: 10-group/about-50-person pilot targets, evaluation measures and controlled call validation.
- [x] Hosting, key-free evaluation path, competitor positioning and prototype limitations included honestly.

## Live link — optional

- [x] Hosted app: https://common-ground-main.onrender.com/; public page and health endpoint checked successfully.
- [ ] Hosting owner confirms Render deployed the latest `main` and tests the public flow. A successful Git push does not by itself prove deployment completed.
- [x] Render Free cold starts and ephemeral local data disclosed; no permanent-storage or uptime guarantee claimed.

## Final submission

- [ ] Read the official evaluation criteria and FAQ.
- [ ] Confirm all three required links/files: public GitHub, public/unlisted YouTube video under 3 minutes, final PDF deck. Include the live link if desired.
- [ ] Submit once per team by the deadline shown on the official page. The supplied screenshot states 30 November, 11:59 PM; recheck the dashboard before submitting.

Only final upload files are retained in `submission/`. See [submission/README.md](submission/README.md) for the upload order and credits.
