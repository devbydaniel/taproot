/** The introduction agents read at the top of /api/agent/openapi.json. */
export const apiDescription = `Taproot is an outliner: pages hold a tree of single-line blocks.

Concepts:
- Page titles are unique. Daily (journal) pages are titled YYYY-MM-DD.
- [[Page Title]], #tag, and #[[multi word]] inside block text link to that page (auto-creating it) and make the block appear in the target page's linked references. Tags render as chips.
- ((blockId)) inside block text references another block; the app shows that block's text in its place. Reads return the reference verbatim: GET /block/{id} reads the referenced block, GET /block/{id}/refs lists the blocks referencing it. Write ((id)) with an id from a read to reference a block.
- A block is a task iff its text starts with 'TODO ' or 'DONE '. Prefer the task endpoint over editing the marker yourself.
- An <every ...> token in a task makes it recurring; completing it via the task endpoint spawns the next instance.
- Blocks are ordered by their array position; ids come back from every read and write — keep them for follow-up edits.
- A block with kind 'chat' is a conversation with the assistant; its text is the title, its id the chat id. GET /chats lists chats, GET /chat/{id} reads a transcript. POST /chat/{id}/wake and POST /chats start the assistant in a chat with an automatic note; nothing writes messages in the user's or the assistant's name.

If the server has a password, every request needs 'Authorization: Bearer <token>' with its TAPROOT_API_TOKEN.

Start with GET /overview. Errors are always {"error": "..."} and say what to do instead.`;
