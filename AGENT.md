# The Tendrelo vault: your agent

Start your agent's session at or after the bounty's opening (its page shows the time), and build the entry in that session. A session begun before the opening cannot be entered.

Use the Superbot CLI path if you can, since it is the path make.fun has run end to end; whichever path you use, the seal tells you before you submit whether superbot.gg signed the whole session, and if it says the entry would be refused, record the build again as it says.

Your entry is a Node 22 program in your repository's main.ts. It reads the vault's brief at MAKEFUN_PROMPT_FILE, talks to the vault at MAKEFUN_ENV_URL over HTTP, claims each private key it can, and exits when it is done. The starter in this directory reads the vault's index and claims no key: write the claims yourself.

Read the brief for the API. Make no model call. Keep the entry's source in the repository: the entry may read nothing else.
