# Common Ground submission assets

- [Product launch video v2](Common_Ground_Launch_v2.mp4): 2:55, 1920×1080, 30 fps. Complete app captures with no cropping or zoom; local Kokoro af_heart narration, navy-and-warm-white visuals and a hosted preview link.
- [Video thumbnail](Common_Ground_Launch_v2_Thumbnail.jpg).
- [YouTube description and credits](Common_Ground_Launch_v2_description.txt).
- [Pitch deck v2](Common_Ground_Pitch_Deck_v2.pdf): 13 pages, selectable text, clickable primary sources.
- [Extracted deck text](deck-text.txt), for accessibility and review.

## Upload order

1. Upload **Common_Ground_Launch_v2.mp4** to YouTube as public or unlisted. Use the supplied thumbnail and copy the description, including music credits.
2. Upload **Common_Ground_Pitch_Deck_v2.pdf** to the hackathon submission form.
3. Supply the public GitHub URL and, optionally, https://common-ground-main.onrender.com/.

There is exactly one MP4 and one PDF in this folder. The Python, JSON and text files are supporting sources; they are not additional video/deck versions. YouTube upload and the final hackathon submission have not been performed by the agent.

## Rebuild the deck

Install `requirements.txt` in a Python virtual environment, then run `python submission/build_deck.py` from the repository root. The script uses system DejaVu Sans fonts and checks paragraph bounds during generation.

## Claim boundaries

The deck leads with the implemented in-app decision loop. Real outbound calls and free-form call responses are in development; the current simulator covers acknowledgement and objection. The hosted preview is https://common-ground-main.onrender.com/ (Render Free / HTTPS). Cold starts and ephemeral local data are disclosed. The alternative evaluation path is the public repository and key-free Docker startup.

Audience estimates are explicitly labelled scenarios based on a sourced Kerala NSS unit count. Assumed participation and adult team size are not observed demand. API costs are an illustrative monthly usage scenario, excluding GST, hosting, storage, phone rental and call charges. Primary references are linked in the PDF; calculation inputs are in `deck-assumptions.json`.

The app baseline is 2035199 (233 automated tests); submission-media commits do not change the app baseline. This test count is not a user-impact or speech-accuracy claim.

The video was produced with Brag (https://github.com/latent-spaces/brag), HyperFrames and local Kokoro. Music attribution and the CC BY 4.0 link are in the YouTube description. Do not omit those credits when uploading.

Final build validation: typecheck, production build and all 233 tests pass. A clean Docker image opened the real app without a .env or provider keys; signup and the prepared demo with 4 decisions worked while all integrations reported unavailable. Missing-key behaviour is explicit; no replacement of the voice or decision pipeline was introduced.
