# Dial da Vinci starter

This starter application is an AI Voice Agent that can answer phone calls and act as Leonardo da Vinci.

The <a href="https://flueframework.com" target="_blank">Flue Framework</a> will be used to create the AI Agent and server.

The call answering functionality and communication with the AI will be handled by the <a href="https://developer.vonage.com/en/voice/voice-api/overview" target="_blank">Vonage Voice API</a>.

## Get started

The easiest way to run this application is by using GitHub Codespaces. This sets up the entire environment automatically in your browser.

1. **Fork this repository** to your own GitHub account.
2. In your new fork, click the green **<> Code** button at the top right of the files list.
3. Select the **Codespaces** tab.
4. Click **Create codespace on main**.

Once the environment loads, the setup script will run automatically to configure your Vonage application!

The setup script will create the Vonage Application and endpoints in your account dashboard needed for this starter application. It will ask for API Key and API Secret which can be found in the [Vonage Dashboard's API Settings](https://dashboard.vonage.com/settings).

It will also ask for your country code to purchase a phone number that will be attached to your application that you can call.

> Note: Make sure that you top up your account first because this application will not work if your account is still in trial mode.

You will also need to add your AI Provider API key for Flue in the .env file that is created once the setup script is complete. More information is in the [Flue Documentation](https://flueframework.com/docs/guide/models/#provider-credentials).

In the `src/agents/leonardo.ts` file, add your AI model to 
```
useModel(''); // Add your model here
```
Flue is compatible with [Pi.dev models](https://pi.dev/models).

For example to use Google's Gemini Pro model:
```
useModel('google/gemini-pro-latest'); // Add your model here
```

Enjoy and let us know what you think!