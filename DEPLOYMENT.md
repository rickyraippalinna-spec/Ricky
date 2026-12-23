# Ricky deployment

Ricky is a general-purpose helper for everyday questions, writing, and planning. It uses the OpenAI API from a server-side function; the API key is never sent to the browser.

## Deploy

GitHub Pages only serves static files and cannot securely run Ricky's API function. To deploy the complete app:

1. Import `rickyraippalinna-spec/Ricky` into a Node-compatible serverless host such as Vercel.
2. In the host's project settings, add `OPENAI_API_KEY` and `RICKY_ACCESS_CODE` as server-side environment variables. Set `OPENAI_MODEL` only if you want to use a model other than the default `gpt-4o-mini`.
3. Use a unique access code and share it with Natacha separately. Do not put either secret in source code or send it in chat.
4. Deploy the project. The resulting site URL and access code are what Natacha will need.

An OpenAI API key and API billing are separate from a ChatGPT subscription. Create and manage the key in the OpenAI platform account that will pay for usage. Never expose it in browser code.

The static preview workflow uses the repository's `GITHUB_TOKEN` only for deployment. Before its first run, enable GitHub Pages in the repository's **Settings → Pages** and set the publishing source to **GitHub Actions**. The workflow token cannot enable Pages for a repository that has not been configured yet.

## Local checks

Use Node.js 20 or newer:

```sh
npm test
npm run dev
```

The preview runs at `http://127.0.0.1:4173`. Set `OPENAI_API_KEY` and
`RICKY_ACCESS_CODE` in the local environment to enable live chat responses:

```sh
OPENAI_API_KEY="your-key" RICKY_ACCESS_CODE="your-private-code" npm run dev
```

The serverless API expects the hosting platform to provide the `OPENAI_API_KEY` and `RICKY_ACCESS_CODE` environment variables. The API also limits message length, conversation size, and response length.

Ricky offers everyday, writing, planning, and learning modes. Recent conversation messages are stored in the browser's session storage so they survive a page refresh in the same tab; the access code is not stored. Use **New chat** to clear the conversation.

Ricky is a separate application; it cannot access this ChatGPT conversation or act as this assistant. Avoid entering sensitive personal information in it, and verify important answers.
