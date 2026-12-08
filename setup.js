import 'dotenv/config';
import fs from 'fs';
import { Vonage } from '@vonage/server-sdk';

let vonage;

const PORT = '3000';

console.log('setup.js running...');
if (process.env.VONAGE_APPLICATION_ID && process.env.VONAGE_PRIVATE_KEY) {
    console.log('Environment variables already set. Skipping setup.');
    process.exit();
}

let step = 'SET_API_KEY';
console.log('Vonage setup utility for GitHub Codespaces -- press "q" to exit');
console.log('This utility will need your Vonage API key and API secret. They will be saved to your .env file,');
console.log('where they will be visible only to you and collaborators on this project.');
console.log('Find your API key and secret at: https://dashboard.vonage.com/getting-started-guide');
console.log('Enter your Vonage API Key:');

const input = process.stdin;
input.on('data', (data) => {
    const inputStr = data.toString().trim();

    if (inputStr === 'q') {
        return process.exit();
    }

    switch (step) {
        case 'SET_API_KEY':
            return setApiKey(inputStr);
        case 'SET_API_SECRET':
            return setApiSecret(inputStr);
        case 'SET_APP_NAME':
            return setAppName(inputStr);
        case 'BUY_NUMBER':
            return buyNumberQuestion(inputStr);
        case 'SET_COUNTRY_CODE':
            return setCountryCode(inputStr);
        case 'ENTER_PHONE_NUMBER':
            return updatePhoneNumber(inputStr);
        default:
    }
});

function setApiKey(data) {
    if (!data) {
        console.log('(Can not be blank.) Enter your Vonage API key:');
    } else {
        process.env.VONAGE_API_KEY = data;
        step = 'SET_API_SECRET';
        console.log('Enter your Vonage API secret:');
    }
}

function setApiSecret(data) {
    if (!data) {
        console.log('(Can not be blank.) Enter your Vonage API secret:');
    } else {
        process.env.VONAGE_API_SECRET = data;
        step = 'SET_APP_NAME';
        console.log('Enter a name for your Application (e.g., Voice-Flue-Demo):');
    }
}

function setAppName(data) {
    if (!data) {
        console.log('(Can not be blank.) Enter a name for your Application (e.g., Voice-Flue-Demo):');
    } else {
        process.env.VONAGE_APPLICATION_NAME = data;
        createApp(data);
    }
}

function buyNumberQuestion(data) {
  if (!data) {
    console.log('(Can not be blank.) Want to Buy a number? (Y/N):');
  } else if (data.toLowerCase() === 'y'){
    step = 'SET_COUNTRY_CODE';
    console.log('Set the country code for your number (ex. US or GB):');      
  } else if (data.toLowerCase() === 'n') {
    // answered No to question
      writeEnv();
  }
  return true;
}

function setCountryCode(data) {
  if (!data) {
    console.log('(Can not be blank.) Set the country code for your number (ex. US or GB):');
  } else {
    buyPhoneNumber(data)      
  }
  return true;
}

function buyPhoneNumber(data){
  const countryCode = data;
  process.env.COUNTRY_CODE = data.toUpperCase();
  //Search for a number
  console.log('Searching for a number in country: ', countryCode);
  vonage.numbers.getAvailableNumbers({
      country: process.env.COUNTRY_CODE,
      features: ['VOICE', 'SMS'],
  })
  .then((results) => {
    const numbers = results.numbers;
    console.log('Found numbers: ', numbers);
    // Purchase a number
    if (numbers.length === 0) {
        console.log('No numbers found in this country. Please try another country code.');
        return;
    }
    console.log('Found a number: ', numbers[0].msisdn);
    vonage.numbers.buyNumber({
        country: numbers[0].country,
        msisdn: numbers[0].msisdn,
    })
    .then((result) => {
        console.log('Bought the number!');
        updatePhoneNumber(numbers[0]);
    })
    .catch((error) => {
        console.error("Error buying number:", error);
    });
  })
  .catch((error) => {
      console.error(error)
  });
}

async function updatePhoneNumber(number) {
  console.log('Adding phone number to application...');
  const options = {
    country: process.env.COUNTRY_CODE,
    msisdn: number.msisdn,
    appId: process.env.API_APPLICATION_ID,
  };

  const resp = await vonage.numbers.updateNumber(options);
  if (resp.errorCode !== '200') {
    console.error(`Error: ${resp.errorCodeLabel}`);
  } else {
    console.log('Added number to application!');
    process.env.VONAGE_PHONE_NUMBER = number.msisdn;
    writeEnv();
  }
}

function createApp(appName) {
    console.log('Creating your Application...');
    vonage = new Vonage({
        apiKey: process.env.VONAGE_API_KEY,
        apiSecret: process.env.VONAGE_API_SECRET
    }, {
        debug: false
    });

    vonage.applications.createApplication({
        name: appName,
        capabilities: {
          voice: {
              webhooks: {
                  answer_url: {
                      address: `https://${process.env.CODESPACE_NAME}-${PORT}.app.github.dev/voice/answer`,
                      http_method: "GET"
                  },
                  event_url: {
                      address: `https://${process.env.CODESPACE_NAME}-${PORT}.app.github.dev/voice/event`,
                      http_method: "POST"
                  }
              }
          },
          messages: {
              webhooks: {
                  inbound_url: {
                      address: `https://${process.env.CODESPACE_NAME}-${PORT}.app.github.dev/webhooks/inbound`,
                      http_method: "POST"
                  },
                  status_url: {
                      address: `https://${process.env.CODESPACE_NAME}-${PORT}.app.github.dev/webhooks/status`,
                      http_method: "POST"
                  }
              }
          },
          rtc: {
              webhooks: {
                  event_url: {
                      address: `https://${process.env.CODESPACE_NAME}-${PORT}.app.github.dev/webhooks/rtcevent`,
                      http_method: "POST"
                  }
              }
          }
        }
    }).then((app) => {
        console.log('Application created with ID:', app.id);
        process.env.VONAGE_APPLICATION_ID = app.id;
        process.env.VONAGE_PRIVATE_KEY = app.keys.private_key;

        fs.writeFile(import.meta.dirname + '/private.key', app.keys.private_key, (err) => {
            if (err) {
                console.log('Error writing private key:', err);
                process.exit(1);
            }
            console.log('Private key saved to private.key');
            const privateKey = fs.readFileSync(import.meta.dirname + '/private.key');
            process.env.VONAGE_PRIVATE_KEY64 = privateKey.toString('base64');

            //Search and Buy phone number
            process.env.VONAGE_APPLICATION_NAME = data.toString().trim();
            step = 'BUY_NUMBER';
            console.log('Want to Buy a number? (Y/N):');
        });
    }).catch((error) => {
        console.error('Error creating Application:', error);
        process.exit(1);
    });
}

function writeEnv() {
    const formattedPrivateKey = process.env.VONAGE_PRIVATE_KEY.replace(/\n/g, '\\n');
    const codespaceUrl = process.env.CODESPACE_NAME
        ? `https://${process.env.CODESPACE_NAME}-${PORT}.app.github.dev`
        : `http://localhost:${PORT}`;

    const contents = `VONAGE_API_KEY="${process.env.VONAGE_API_KEY}"
VONAGE_API_SECRET="${process.env.VONAGE_API_SECRET}"
VONAGE_APPLICATION_NAME="${process.env.VONAGE_APPLICATION_NAME}"
VONAGE_APPLICATION_ID="${process.env.VONAGE_APPLICATION_ID}"
VONAGE_PRIVATE_KEY="${formattedPrivateKey}"
VONAGE_PRIVATE_KEY64="${process.env.VONAGE_PRIVATE_KEY64}"
COUNTRY_CODE="${process.env.COUNTRY_CODE}"
VONAGE_PHONE_NUMBER="${process.env.VONAGE_PHONE_NUMBER}"
CODESPACE_URL="${codespaceUrl}"
BASE_URL = "${process.env.CODESPACE_NAME}-${PORT}.app.github.dev"
# Make sure to add your AI Provider API key for Flue here, e.g.,
# ANTHROPIC_API_KEY="sk-ant-..."
# OPENAI_API_KEY="sk-..."
# GEMINI_API_KEY="..."
# see more information here: https://flueframework.com/docs/guide/models/#provider-credentials
`;

    fs.writeFile(import.meta.dirname + '/.env', contents, (err) => {
        if (err) {
            console.log('Error writing .env file:', err);
            process.exit(1);
        }
        console.log('\n✅ Setup Complete! Environment variables saved to .env');
        console.log('\nRun "npm start" to start your server if not already running.');
        process.exit();
    });
}