# Common Ground submission assets

- [Product launch video v2](Common_Ground_Launch_v2.mp4): 2:55, 1920×1080, 30 fps. Complete app captures with no cropping or zoom; local Kokoro af_heart narration.
- [Video thumbnail](Common_Ground_Launch_v2_Thumbnail.jpg).
- [YouTube description and credits](Common_Ground_Launch_v2_description.txt).
- [Pitch deck v2](Common_Ground_Pitch_Deck_v2.pdf): 12 pages, selectable text, clickable primary sources. `Common_Ground_Pitch_Deck.pdf` is the same current deck.
- [Extracted deck text](deck-text.txt), for accessibility and review.

## Rebuild the deck

Install `requirements.txt` in a Python virtual environment, then run `python submission/build_deck.py` from the repository root. The script uses system DejaVu Sans fonts and checks paragraph bounds during generation.

## Claim boundaries

The deck leads with the implemented in-app decision loop. Real outbound calls and free-form call responses are in development; the current simulator covers acknowledgement and objection. No hosting URL is supplied in this deck. The evaluation path is the public repository and Docker setup.

Audience estimates are explicitly labelled scenarios based on a sourced Kerala NSS unit count. Assumed participation and adult team size are not observed demand. API costs are an illustrative monthly usage scenario, excluding GST, hosting, storage, phone rental and call charges. Primary references are linked in the PDF; calculation inputs are in `deck-assumptions.json`.

The app baseline is d72409f (198 automated tests); submission-media commits do not change the app baseline. This test count is not a user-impact or speech-accuracy claim.

The video was produced with Brag (https://github.com/latent-spaces/brag), HyperFrames and local Kokoro. Music attribution and the CC BY 4.0 link are in the YouTube description. Do not omit those credits when uploading.
