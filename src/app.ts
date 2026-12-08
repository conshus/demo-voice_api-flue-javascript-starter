import { init } from '@flue/runtime';
import { createAgentRouter } from '@flue/runtime/routing';
import { Hono } from 'hono';
import { Leonardo } from './agents/leonardo.ts';
import { serveStatic } from '@hono/node-server/serve-static';
import fs from 'node:fs';
import { Vonage } from '@vonage/server-sdk';

// Vonage setup
const appId = process.env.VONAGE_APPLICATION_ID;
let privateKey;

if (process.env.VONAGE_PRIVATE_KEY) {
  try {
    privateKey = fs.readFileSync(process.env.VONAGE_PRIVATE_KEY, 'utf8');
  } catch (error) {
    // PRIVATE_KEY entered as a single line string
    privateKey = process.env.VONAGE_PRIVATE_KEY.replace(/\\n/g, '\n');
  }
} else if (process.env.VONAGE_PRIVATE_KEY64) {
  privateKey = Buffer.from(process.env.VONAGE_PRIVATE_KEY64, 'base64');
}

const vonageCredentials = {
  applicationId: appId,
  privateKey: privateKey
};
const vonage = new Vonage(vonageCredentials);

const app = new Hono();
const host = process.env.BASE_URL!;

type FlueAgent = Parameters<typeof createAgentRouter>[0];

const agents: Record<string, FlueAgent> = {
  "leonardo": Leonardo,
};


const agentWelcomes: Record<keyof typeof agents, string> = {
  "leonardo": "Buongiorno! I am Leonardo da Vinci. What curiosity brings you to speak with me today?",
};


const agent = "leonardo";
const agentWelcome = agentWelcomes[agent];

// app.use('/public/*', serveStatic({ root: './' }));
app.get('/Ink_on_Iron.mp3', serveStatic({ root: './public' }));

// ⌄⌄⌄ Vonage NCCO Helper Functions ⌄⌄⌄
const generateTalkAction = (text: string) => ({
  action: 'talk',
  text: text,
  language: 'it-IT',
  style: 6,
  premium: true
});

const generateInputAction = (callUUID: string) => ({
  action: 'input',
  type: ['speech'],
  eventUrl: [`https://${host}/speech?uuid=${callUUID}`],
  speech: {
    language: 'en-US',
    endOnSilence: 2,
    startTimeout: 15,
    maxDuration: 30,
  },
});

// ─── VONAGE: Answer URL (GET) ─────────────────────────────────────────────────
// Called by Vonage when the user's call is answered.
// Returns an NCCO that greets the caller and immediately begins listening.

// ⌄⌄⌄ Vonage Answer Webhook ⌄⌄⌄
app.get('/voice/answer', async (c) => {
  const callUUID = c.req.query('uuid') ?? '';

  return c.json([
    generateTalkAction(agentWelcome),
    generateInputAction(callUUID)
  ]);

});


// ─── VONAGE: Speech Result Webhook (POST) ─────────────────────────────────────
// Called by Vonage with the ASR transcript of what the user said.

// ⌄⌄⌄ /speech endpoint ⌄⌄⌄
app.post('/speech', async (c) => {
  const callUUID = c.req.query('uuid') ?? '';
  const body = await c.req.json();

  const transcript: string = body?.speech?.results?.[0]?.text ?? '';

  console.log(`[ASR] Call ${callUUID}: "${transcript}"`);

  if (!transcript.trim()) {
    return c.json([
      generateTalkAction('Forgive me, I did not hear you clearly. Could you speak again?'),
      generateInputAction(callUUID)
    ]);
  }

  const instance = init(agents[agent], { id: callUUID });

  // Guarantee durable admission first (fast, non-blocking)
  let receipt;
  try {
    receipt = await instance.dispatch(transcript);
  } catch (dispatchError) {
    console.error('[Flue Dispatch Error]', dispatchError);
    return c.json([
      generateTalkAction('My connection seems unstable at the moment. Please ask me again.'),
      generateInputAction(callUUID),
    ]);
  }

  // Start the read task using the confirmed receipt
  const readTask = (async (): Promise<string> => {
    try {
      const reply = await instance.read(receipt);

      if (!reply?.text) {
        console.error('[Flue] Empty response:', JSON.stringify(reply));
        return 'My thoughts drifted for a moment. What were we discussing?';
      }

      console.log(`[${agent} reply]`, reply.text);
      return reply.text;
    } catch (readError) {
      console.error('[Flue Read Error]', readError);
      return 'My connection seems unstable at the moment. Please ask me again.';
    }
  })();

  // 3-Second Timeout
  const timeoutPromise = new Promise((resolve) =>
    setTimeout(() => resolve('TIMEOUT'), 3000)
  );

  // Race Condition & Background Transfer
  try {
    // const raceResult = await Promise.race([agentTask, timeoutPromise]);
    const raceResult = await Promise.race([readTask, timeoutPromise]);

    if (raceResult === 'TIMEOUT') {
      const backgroundTask = async () => {
        try {
          const delayedReply = await readTask;
          if (!activeCalls.has(callUUID)) return; // Caller already hung up

          await vonage.voice.transferCallWithNCCO(callUUID, [
            generateTalkAction(delayedReply),
            generateInputAction(callUUID)
          ]);
        } catch (bgError: any) {
          console.error('[Background Task Error]', bgError);
          if (bgError.response) {
            const errorBody = await bgError.response.json();
            console.error('Vonage API Error Details:', JSON.stringify(errorBody, null, 2));
          } else {
            console.error('Unknown Error:', bgError);
          }

          if (!activeCalls.has(callUUID)) return;

          await vonage.voice.transferCallWithNCCO(callUUID, [
            generateTalkAction('I seem to have lost my train of thought. What were we discussing?'),
            generateInputAction(callUUID)
          ]);
        }
      };

      // On Cloudflare Workers, use: c.executionCtx.waitUntil(backgroundTask());
      backgroundTask();
      console.log('Hmmmmm.....');

      return c.json([
        generateTalkAction('Hmmmmm... Let me think about that.'),
        {
          action: 'stream',
          streamUrl: [`https://${host}/Ink_on_Iron.mp3`],
          loop: 0
        }
      ]);

    } else {
      // AI responded within 3 seconds
      return c.json([
        generateTalkAction(raceResult as string),
        generateInputAction(callUUID)
      ]);
    }

  } catch (err) {
    console.error('[Route Error]', err);
    return c.json([
      generateTalkAction('An unexpected error occurred. Please try again.'),
      generateInputAction(callUUID)
    ]);
  }
});

// ─── VONAGE: Event URL (POST) ─────────────────────────────────────────────────

const activeCalls = new Set<string>();

// ⌄⌄⌄ Vonage Event Webhook ⌄⌄⌄

// Mark call active on start, remove on hangup
app.post('/voice/event', async (c) => {
  const event = await c.req.json();
  const callUUID = event.uuid;

  if (event.status === 'answered') {
    console.log('event answered!');
    activeCalls.add(callUUID);
    console.log(activeCalls);
  }

  if (event.status === 'completed') {
    console.log('event completed!');
    activeCalls.delete(callUUID);
    console.log(activeCalls);

    // Abort any in-flight agent turn if mounted on HTTP
    await fetch(`https://${host}/agents/${agent}/${callUUID}/abort`, {
      method: 'POST',
    }).catch(() => { });
  }

  return c.json({ ok: true });
});


// ─── Landing Page (GET /) ─────────────────────────────────────────────────────
app.get('/', (c) => {
  const phoneNumber = process.env.VONAGE_PHONE_NUMBER || 'Number not configured in .env';
  // Strip spaces/dashes for a valid clickable tel: link
  const telHref = phoneNumber.replace(/[^\d+]/g, '');

  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Speak with Leonardo da Vinci</title>
  <style>
    body {
      font-family: system-ui, -apple-system, sans-serif;
      background: #141210;
      color: #f4efe6;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 1.5rem;
    }
    .card {
      max-width: 480px;
      background: #1f1c18;
      border: 1px solid #3a3228;
      border-radius: 12px;
      padding: 2rem;
      text-align: center;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
    }
    h1 {
      margin-top: 0;
      color: #e5b96b;
      font-size: 1.75rem;
    }
    a, p {
      line-height: 1.6;
      color: #d3c9b8;
    }
    .phone-box {
      display: inline-block;
      margin: 1.25rem 0;
      padding: 0.85rem 1.5rem;
      background: #2b2620;
      border: 1px solid #e5b96b;
      border-radius: 8px;
      font-size: 1.5rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      color: #ffffff;
      text-decoration: none;
    }
    .phone-box:hover {
      background: #383129;
    }
    .steps {
      text-align: left;
      margin-top: 1.5rem;
      padding-left: 1.25rem;
      color: #b8ad9c;
      font-size: 0.95rem;
    }
    .steps li {
      margin-bottom: 0.5rem;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>Speak with Leonardo da Vinci</h1>
    <p>Call the <a href="https://developer.vonage.com/en/voice/voice-api/overview" target="_blank">Vonage Voice API</a> number below to start a live voice conversation powered by <a href="https://flueframework.com" target="_blank">Flue</a>:</p>
    
    <a class="phone-box" href="tel:${telHref}">${phoneNumber}</a>

    <ol class="steps">
      <li>Dial the number above from your phone.</li>
      <li>Wait for Leonardo's greeting (<em>"Buongiorno!"</em>).</li>
      <li>Ask him about art, flight, anatomy, or his inventions in Milan and Rome.</li>
    </ol>
  </div>
</body>
</html>`);
});


// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', (c) => c.json({ ok: true }));


// ─── Mount Flue routes at root ────────────────────────────────────────────────
// Create a route for each of the Agents available at POST /agents/{agent}/:id
for (const [name, agentFn] of Object.entries(agents)) {
  app.route(`/agents/${name}`, createAgentRouter(agentFn));
}
// app.route('/agents/leonardo', createAgentRouter(Leonardo));

export default app;

