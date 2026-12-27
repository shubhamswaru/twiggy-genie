# Twiggy Genie

Genie uses Next.js server routes to authenticate users and stream chat events. Each chat turn calls the same bearer-authenticated Streamable HTTP endpoint at `/mcp` that external assistants use. The MCP adapter forwards user credentials and validated inputs to the NestJS Commerce API. PostgreSQL stores profiles, sessions, catalogue data, carts, approvals and orders.

The commerce transaction locks the user's cart, validates diet, allergens, budget and restaurant availability, and checks the current preview before placing an order. High-value checkout rotates the confirmation ID and requires a second approval. The order status simulator persists transition times. On Vercel, tracking and cancellation reconcile overdue stages on demand.

Local development uses three processes. On Vercel the web app, commerce routes and MCP endpoint share one project and public origin. Use a persistent PostgreSQL database and run the committed Prisma migrations and catalogue seed before accepting traffic. `DATABASE_URL` and the Gemini credential are server-side environment variables.

