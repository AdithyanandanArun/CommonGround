"""Generate the text-readable submission deck. Run with reportlab + pymupdf installed."""
from pathlib import Path
from xml.sax.saxutils import escape
import json
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle

OUT=Path(__file__).parent
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
pdfmetrics.registerFont(TTFont('Deck',FONT))
pdfmetrics.registerFont(TTFont('DeckBold',FONT.replace('.ttf','-Bold.ttf')))
W,H=960,540
BG='#F4F1EA'; PANEL='#FFFDF8'; LINE='#D9DFE2'; INK='#1C3047'; MUTED='#5F6F7D'
TEAL='#315B7E'; CORAL='#A5443B'; SAGE='#E8EFF5'; SUN='#E7D5AD'; SOFT='#F5EEE2'
c=canvas.Canvas(str(OUT/'Common_Ground_Pitch_Deck_v2.pdf'),pagesize=(W,H))
c.setTitle('Common Ground | The current plan. Every voice included.')
c.setAuthor('Common Ground team')
c.setSubject('Problem and solution | Who it is for | What it depends on | Launch plan')
BOXES=[]; PAGE=0

def rect(x,y,w,h,fill=PANEL,stroke=LINE,r=14):
 c.setFillColor(HexColor(fill)); c.setStrokeColor(HexColor(stroke))
 c.roundRect(x,y,w,h,r,fill=1,stroke=1)

def text(x,top,w,s,size=15,color=INK,bold=False,leading=None,maxh=None):
 p=Paragraph(s,ParagraphStyle('t',fontName='DeckBold' if bold else 'Deck',fontSize=size,leading=leading or size*1.35,textColor=HexColor(color)))
 _,h=p.wrap(w,H)
 if maxh is not None: assert h<=maxh+.1,(PAGE,s,h,maxh)
 assert x>=0 and x+w<=W+.1 and top-h>=39,(PAGE,s,top-h)
 p.drawOn(c,x,top-h); BOXES.append({'page':PAGE,'text':s,'box':[x,top-h,x+w,top]})
 return h

def page(n,section,title,sub=''):
 global PAGE
 PAGE=n;c.setFillColor(HexColor(BG));c.rect(0,0,W,H,fill=1,stroke=0)
 c.setFillColor(HexColor(SUN));c.circle(938,526,72,fill=1,stroke=0)
 c.setFillColor(HexColor(SAGE));c.circle(-28,52,94,fill=1,stroke=0)
 text(36,514,870,'COMMON GROUND  /  '+section.upper(),10,TEAL,True)
 size=29
 while pdfmetrics.stringWidth(title,'DeckBold',size)>888:size-=.5
 text(36,480,888,title,size,INK,True,maxh=40)
 if sub:text(36,433,888,sub,13,MUTED,maxh=38)
 c.setStrokeColor(HexColor(LINE));c.line(36,37,924,37)
 c.setFont('Deck',8);c.setFillColor(HexColor(MUTED));c.drawString(36,21,'SCALER × WISPR FLOW  •  EVERYDAY ACCESS FOR ALL  •  PROTOTYPE')
 c.setFont('DeckBold',10);c.drawRightString(924,20,f'{n:02}')

def card(x,y,w,h,tag,title,body,accent=TEAL,fill=PANEL):
 rect(x,y,w,h,fill)
 text(x+18,y+h-17,w-36,tag,10,accent,True,maxh=28)
 ht=text(x+18,y+h-42,w-36,title,19,INK,True,maxh=82)
 bodytop=y+h-52-ht
 text(x+18,bodytop,w-36,body,13.2,MUTED,maxh=bodytop-y-15)

def foot(s):text(36,65,888,s,9,MUTED,maxh=25)
def done():c.showPage()

page(1,'Problem and solution','The plan changed. Did everyone get a say?','Common Ground: multilingual voice conversations that become a current plan and explicit agreement.')
card(36,184,427,211,'THE PROBLEM','The conversation moves on. Someone gets left behind.','Plans change in scattered messages. An organiser must work out which version holds, who understood it and who still needs to answer.',CORAL,SOFT)
card(481,184,443,211,'WORKING SOLUTION','One current plan. Clear responses.','Speak, review and send. The app tracks proposals, versions and agreement, then catches returning members up on important changes.',TEAL,SAGE)
text(42,155,870,'Speak → review → agree → update → catch up',22,TEAL,True)
text(42,112,870,'Next: a consent-based two-way call for people away from the app.',15,INK)
foot('Status: working in-app prototype. Real outbound calls and free-form call responses are in development.')
done()

page(2,'Problem and solution / working prototype','From a spoken idea to a shared decision.','English • Malayalam • Hindi • Tamil | Reviewable transcripts, original recordings and recipient-language playback.')
card(36,176,284,218,'01 / CONVERSATION','“Let’s meet at six.”','The speaker reviews the transcript. AI interprets proposals, questions, agreements and changes from the conversation. Ambiguous replies ask for clarification.')
card(338,176,284,218,'02 / AGREEMENT','Who accepted this plan?','Named agree/disagree responses attach to the current arrangement. Reading, listening, acknowledgement and agreement remain separate signals.')
card(640,176,284,218,'03 / CHANGE & RETURN','“Actually, make it seven.”','A new version can reopen affected decisions. Returning members hear relevant missed changes and the current result, rather than the entire conversation.')
text(42,143,870,'233 automated tests passed at app revision 2035199. [1]',18,TEAL,True)
foot('Engineering validation; not a measured user-impact or speech-accuracy result. Detailed verification boundaries: appendix.')
done()

page(3,'Problem and solution / next step','A call that brings the response back.','For a phone-reachable member who is away from the app, lacks a smartphone or prefers calls.')
steps=[('01','Hear the plan','A consent-based call explains the plan, changes and unanswered point in their language.'),('02','Give a real answer','Agree, disagree, ask a question or propose a change by speaking.'),('03','Confirm it','Read the captured answer back before it changes the group’s plan.'),('04','Update Decisions','Attach the response to the current version and seek fresh agreement where needed.')]
for i,(tag,title,body) in enumerate(steps):card(36+i*225,201,213,194,tag,title,body)
rect(36,94,888,86,SAGE)
text(54,162,850,'“I cannot do six. Can we make it seven?”',20,TEAL,True)
text(54,129,850,'The intended result is a new proposal in Decisions—not merely a delivered notification.',14,INK)
foot('PLANNED: current simulator handles acknowledgement / objection. Real calling and free-form proposals are not live.')
done()

page(4,'Who it is for','A general audience. One specific coordination problem.','Initial audience: adults 18–50 whose group needs a clear response to a changing plan.')
card(36,165,284,230,'COMMUNITY & STUDENT TEAMS','The meeting point moved.','An event crew changes the venue. Members speak different languages; one is away from chat. Everyone needs the current location and a way to flag transport constraints.')
card(338,165,284,230,'FRIENDS, FAMILIES & CARE','The responsibility changed.','Relatives move a visit or handoff. A caregiver prefers calls. Their availability must reach the whole group instead of being relayed through one person.')
card(640,165,284,230,'SMALL & FIELD TEAMS','The shift needs an answer.','A shop or volunteer team changes a shift. A member can cover only after seven. That answer must become part of the plan, not another buried voice note.')
text(42,135,870,'The job: close the gap between a changed plan and an explicit response.',17,TEAL,True)
foot('Illustrative situations. The phone channel is the planned extension; no existing product is claimed to be the only possible solution.')
done()

page(5,'Who it is for / audience estimate','Start with an identifiable group network.','Bottom-up Kerala student-volunteer scenario; broader everyday groups remain an expansion opportunity.')
card(36,193,284,202,'SOURCED STARTING POOL','2,313 NSS units','Kerala’s NSS network has 231,300 student-youth volunteers across 20 universities and 7 directorates, per the 12 March 2026 parliamentary answer. [2]')
card(338,193,284,202,'OUR PLANNING ASSUMPTIONS','5–10% of units','Assume one relevant project team per participating unit and 5–10 adult members per team. These are scenario inputs to test, not published adoption or language-fit rates.',CORAL,SOFT)
card(640,193,284,202,'CALCULATED SCENARIO','116–231 teams','2,313 × 5–10% × 1 team, rounded. At 5–10 members: roughly 580–2,310 participant places. This is an initial reach scenario, not proven demand.',TEAL,SAGE)
text(42,165,870,'India context: 886m active internet users; 870m used Indic languages in 2024. [3]',15,INK,True)
text(42,127,870,'57% of urban internet users preferred Indic-language content. [3]',15,TEAL,True)
foot('Network counts do not establish age, multilingual need or willingness to adopt. Validate eligibility with organisers; do not add overlapping student/community segments.')
done()

page(6,'Positioning / competitors','Voice is shared territory. Decision closure is our focus.','Carbon Voice and Loomio solve real parts of this problem; our differentiation is the combined workflow.')
card(36,157,284,238,'CARBON VOICE','Async voice collaboration','Published capabilities include transcription, summaries, AI catch-up, action items and translated playback. Language and summarisation are overlap—not unique claims for us. [4]')
card(338,157,284,238,'LOOMIO','Async group decisions','Structured proposals, consensus/consent voting, outcomes and content translation. Explicit group decision-making is also established territory. [5]')
card(640,157,284,238,'COMMON GROUND','Voice → current plan → response','Our implemented focus combines reviewed voice input, versioned arrangements, explicit responses and selective catch-up. Next: a two-way call that returns an answer to the decision.',TEAL,SAGE)
text(42,126,870,'Our wedge: everyday multilingual groups, with a planned phone participation loop.',17,TEAL,True)
foot('Positioning based on official product documentation, not comparative performance testing or a claim that competitors lack unlisted capabilities.')
done()

page(7,'What it depends on / technology','Indian-language voice. Explicit state underneath.','Server-configured Sarvam enables voice for everyone. Optional encrypted group-admin key setup is also implemented.')
rows=[('Saaras v4','Speech → transcript','Indic speech + automatic language detection.'),('Sarvam Translate v1','Recipient-language text','Translation; transliteration for romanised Indic text.'),('Bulbul v3','Text → spoken playback','Selected-language voices and speaking pace.'),('Sarvam 105B','Context → intent / recap','Contextual interpretation, backed by validated state.'),('React + Fastify + SQLite','UI, API, persistent state','TypeScript rules own votes and plan versions.')]
for i,(name,role,why) in enumerate(rows):
 y=338-i*55;rect(36,y,888,48)
 text(50,y+35,235,name,12,TEAL,True)
 text(300,y+35,240,role,12,INK,True)
 text(550,y+35,356,why,11.5,MUTED)
foot('[1,6] Model IDs checked in source. Four app languages today; provider language coverage varies by API. Selection reflects fit, not a claim of benchmark superiority.')
done()

page(8,'What it depends on / resilience','Keep the decision state when a provider fails.','Current dependencies: Sarvam cloud APIs, connectivity and app hosting. Telephony adds a provider and callbacks.')
card(36,169,427,226,'CURRENT / FAILURE BEHAVIOUR','The app can still hold the plan.','Typing, deterministic interpretation and existing plan state remain available if cloud AI is unavailable. Transcription, translation or generated speech may stop; a basic recap can replace the AI recap.',TEAL,SAGE)
card(481,169,443,226,'FUTURE / WISPR OPTION','Replace the listening step, after testing.','Wispr documents REST and WebSocket audio-to-text APIs. Once access is available, evaluate an ASR adapter for mixed-language and telephone audio. Translation, speech output and decision reasoning still need other services. [7]')
text(42,139,870,'If usage gets expensive: cache repeated output, cap pilot usage and keep typed participation.',15,TEAL,True)
foot('Caching and budget caps are proposed pilot controls. Provider replacement is future work; no complete on-device/offline processing is claimed.')
done()

page(9,'What it depends on / operating cost','About ₹126 per group-month in this usage scenario.','Illustrative Sarvam API spend for one 5-person group; excludes GST, hosting, storage, phone rental and calls. [6]')
rect(36,112,588,282)
text(52,376,550,'ASSUMED MONTHLY BILLABLE USAGE × PAY-AS-YOU-GO RATE',10,TEAL,True)
rows=[('STT: 100 clips × 18 sec = 30 min','₹0.49/min','₹14.70'),('Translation: 20,000 characters','₹2 / 1,000','₹40.00'),('Transliteration: 5,000 characters','₹2 / 1,000','₹10.00'),('Bulbul v3: 20,000 characters','₹3 / 1,000','₹60.00'),('105B: 100k input + 10k output tokens','₹10 / ₹25 per 1m','₹1.25')]
for i,(usage,rate,total) in enumerate(rows):
 y=342-i*37
 text(52,y,315,usage,11.3,INK)
 text(369,y,157,rate,10.5,MUTED)
 text(542,y,66,total,11,TEAL,True)
text(52,143,540,'Total = ₹125.95 per group-month',17,TEAL,True)
card(642,112,282,282,'BUDGET STRESS TEST','What if rates double?','Same assumed usage: about ₹252 / group-month.<br/><br/>10 pilot groups: about ₹1,260 / month before excluded costs.<br/><br/>Meter real usage before setting a pilot budget or paid plan.',TEAL,SAGE)
foot('Rates checked 30 Nov 2026. LLM rates are introductory through end-2026. Character totals aggregate recipient languages, summaries and playback; not 20k per person.')
done()

page(10,'Launch plan','10 groups. About 50 people. One repeatable loop.','Everyday Access for All: broad usefulness, recruited through specific communities.')
card(36,178,284,217,'1 / RECRUIT & LEARN','Kerala + student teams','Invite five Kerala community groups and five student teams via organisers and college clubs. Test current-plan understanding and clear responses.')
card(338,178,284,217,'2 / VALIDATE REAL CALLS','Summary → answer → decision','Trial the call loop with consent, recipient checks, missed calls and obsolete plans. Validate telephone audio before expanding access.')
card(640,178,284,217,'3 / EARN EXPANSION','Measure, then invite more','Track repeat use, response time, missed changes, corrections and cost. Recruit via referrals; add languages after native-speaker evaluation.')
text(42,147,870,'Evaluation path: public GitHub + docker compose up --build',17,TEAL,True)
text(42,111,870,'Hosted preview: common-ground-main.onrender.com  |  Details on the next slide.',13,MUTED)
foot('Status: in-app prototype implemented; calls simulated. Pilot sizes are targets, not traction. The hosted preview is for hackathon evaluation.')
done()

page(11,'Hosted preview / evaluation','Try the real prototype in your browser.','Hosted on Render Free with HTTPS. App and health endpoint returned HTTP 200 during our check.')
card(36,165,284,230,'HOSTING','A live hackathon preview','React client + Fastify API + local SQLite and recording storage. Render Free may cold-start after idle time. Local data can reset on spin-down, restart or redeploy. [8]')
card(338,165,284,230,'WITHOUT SECRETS','One-command local startup','docker compose up --build opens the app without a .env. Accounts, typing, rules, decisions and the prepared demo work. Speech recognition requires a configured API key.')
card(640,165,284,230,'ACCESS & CONSENT','Prototype safeguards','Password hashing, expiring sessions and explicit call consent. Server API keys stay off the client; optional group keys are encrypted at rest. Real calls are still in development.')
text(42,145,870,'https://common-ground-main.onrender.com/',21,TEAL,True)
c.linkURL('https://common-ground-main.onrender.com/',(36,110,924,151),relative=0,thickness=0)
text(42,95,870,'Render Free instance fee: ₹0; usage quotas and external API costs still apply. [8]',13,MUTED)
foot('Preview deployment, not durable production hosting. No uptime or permanent-data guarantee. Judges can also evaluate locally with Docker.')
done()

sources=[
('[1] Common Ground / implementation & engineering checks','https://github.com/AdithyanandanArun/CommonGround/tree/2035199','App baseline 2035199; adapters name models; 233 automated tests. Theme and submission updates do not change the decision engine.'),
('[2] Ministry of Youth Affairs / Rajya Sabha answer, 12 Mar 2026','https://sansad.in/getFile/annex/270/AU2397_LIvUt8.pdf?source=pqars','Question 2397, PDF page 1: Kerala has 2,313 NSS units and 231,300 volunteers, in 20 universities and 7 directorates.'),
('[3] IAMAI / Kantar / Internet in India 2024','https://www.iamai.in/sites/default/files/research/Kantar_%20IAMAI%20report_2024_.pdf','PDF pages 4 and 13: 886m active users; 870m Indic-language users; 57% urban Indic-content preference. National context, not market demand.'),
('[4] Carbon Voice / official product pages','https://www.getcarbon.app/homeversion2-1','Async voice, transcription, summaries, AI catch-up, action items and translated playback. Also getcarbon.app/features.'),
('[5a] Loomio / proposals and polls','https://www.loomio.com/docs/en/user_manual/polls/intro_to_decisions','Structured responses, proposal templates and outcomes; consensus and consent are established workflows.'),
('[5b] Loomio / languages and translation','https://www.loomio.com/docs/en/user_manual/users/translation','Documents interface/content translation and an automatic translation preference.'),
('[6] Sarvam / current pricing and rate limits','https://docs.sarvam.ai/api/getting-started/pricing','PAYG: STT ₹0.49/min; translation/transliteration ₹2/1k characters; Bulbul v3 ₹3/1k; 105B ₹10 input / ₹25 output per 1m tokens. GST excluded.'),
('[7] Wispr Flow / Voice Interface API','https://api-docs.wisprflow.ai/introduction','REST and WebSocket transcription documented. Access and suitability for Common Ground have not been validated.'),
('[8] Render / Free web services','https://render.com/docs/free','Free instances spin down after 15 minutes idle; startup can take about a minute. Local files, including SQLite data, are ephemeral.')]
page(12,'Appendix / sources','Evidence behind the problem and audience.','Sources checked 30 November 2026. Links are clickable; all slide text is selectable.')
for i,(title,url,desc) in enumerate(sources[:4]):
 y=394-i*74
 text(39,y,880,title,13,TEAL,True)
 text(39,y-23,880,desc,11,MUTED,maxh=40)
 c.linkURL(url,(36,y-63,924,y+3),relative=0,thickness=0)
foot('Audience formula: units × scenario participation × one team × assumed team size. Inputs 5–10%, one team and 5–10 adults are team assumptions, not sourced rates.')
done()
page(13,'Appendix / sources & boundaries','Dependencies, comparisons and claim boundaries.','One status: working in-app prototype; simulated calls; real telephony and free-form call responses in development.')
for i,(title,url,desc) in enumerate(sources[4:]):
 y=394-i*56
 text(39,y,880,title,12.5,TEAL,True)
 text(39,y-21,880,desc,10.5,MUTED,maxh=37)
 c.linkURL(url,(36,y-54,924,y+3),relative=0,thickness=0)
text(39,99,880,'Boundaries: 18–50 is our audience choice, not a verified Wispr demographic. NSS includes mixed age groups; adult and language-fit eligibility remain unmeasured. Team/participant counts are scenario places, not unique verified users. Tests do not establish impact or speech accuracy. Scenarios are illustrative. No exclusive feature or competitor-superiority claim is made.',10,MUTED,maxh=55)
done()
c.save()
(OUT/'deck-layout.json').write_text(json.dumps(BOXES,indent=2))
try:
 import pymupdf
 doc=pymupdf.open(OUT/'Common_Ground_Pitch_Deck_v2.pdf')
 (OUT/'deck-text.txt').write_text('\n\n'.join(f'SLIDE {i+1}\n'+p.get_text() for i,p in enumerate(doc)))
except ImportError:pass
print('Built 13-page deck:',OUT/'Common_Ground_Pitch_Deck_v2.pdf')
