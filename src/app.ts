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
          if (!activeCalls.has(callUUID)) return;
          console.error('[Background Task Error]', bgError);
          if (bgError.response) {
            const errorBody = await bgError.response.json();
            console.error('Vonage API Error Details:', JSON.stringify(errorBody, null, 2));
          } else {
            console.error('Unknown Error:', bgError);
          }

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
app.post('/event', async (c) => {
  const event = await c.req.json();
  const callUUID = event.uuid;

  if (event.status === 'answered') {
    activeCalls.add(callUUID);
  }

  if (event.status === 'completed') {
    activeCalls.delete(callUUID);

    // Abort any in-flight agent turn if mounted on HTTP
    await fetch(`https://${host}/agents/${agent}/${callUUID}/abort`, {
      method: 'POST',
    }).catch(() => { });
  }

  return c.json({ ok: true });
});


// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', (c) => c.json({ ok: true }));


// ─── Mount Flue routes at root ────────────────────────────────────────────────
// Create a route for each of the Agents available at POST /agents/{agent}/:id
for (const [name, agentFn] of Object.entries(agents)) {
  app.route(`/agents/${name}`, createAgentRouter(agentFn));
}

export default app;

