---
name: beacon-guide
description: The definitive guide for agents to orchestrate the BitVector ecosystem via the Beacon MCP server. Covers prompt expansion, human-in-the-loop protocols, and troubleshooting.
category: creativity
tags: [beacon, bitvector, graydient, navigator, render]
---

# Beacon Master Guide

This skill provides the standard operating procedure for agents interacting with the BitVector ecosystem via the Beacon MCP server.

## 1. The Mental Model
Beacon is the bridge between the Agent and the BitVector ecosystem.
- **Navigator:** The coordinator (handles metadata, auth, and render orchestration).
- **Graydient:** The upstream inference provider for BitVector.
- **Vector:** The Discord bot for user interaction.
- **Spyglass:** The web client for visualization.
- **Beacon:** The MCP server providing the tools you are using right now.

## 2. Core Workflow: The "Render" Lifecycle
When a user asks for an image or video, follow this strict sequence:

### Phase A: Discovery & Selection
1.  **Identify Intent:** Identify the requested output and inputs, then select the matching capability—e.g. `txt2img`, `txt2vid`, `img2img`, `img2vid`, `vid2vid`, or audio capabilities when available.
    - Use the `list_workflow_facets` tool when uncertain about available workflow capabilities, and is a great "first tool" to reach for at the start of a session.
2.  **Search Workflows:** First, check the newest workflows to see if any seem relevant to the user's request. The `search_workflows` tool without any query by default returns the first 10 newest workflows. Expand the `limit` if necessary.
    Failing that, use `search_workflows` with relevant keywords (e.g., "photorealistic", "anime", "cinematic").
    - `search_models` also exists, as a primary renderer you would filter this down to the type `CHECKPOINT`. However, checkpoint models are typically far older (uses Stable Diffusion 1.5 / Stable Diffusion XL) which is limited, and only supports txt2img.
    They are still available to use if really necessary, but the majority of user requests will be better suited with a workflow based instead, as they have more capabilities, and use newer "backing" models.
    `search_models` also allows you to search for available LoRAs that might pair well with the user's request.
3.  **Select Renderer:** Choose a workflow or checkpoint model based on the "vibe" of the request.
    - *Pro Tip:* Prefer workflows whose metadata, examples, capability, and associated skill fit the user’s requested medium and outcome.
     Current popular model families can be useful signals, but workflow metadata and associated skills take precedence.
4.  **Prompt Expansion:** **NEVER** pass a raw user prompt to the renderer. Expand it into a high-fidelity "Cinematic Expansion":
    - Subject details (texture, material, action).
    - Environment/Background (lighting, weather, architecture).
    - Technical specs (camera angle, lens type, resolution, render engine style).
    - (For Anime-based Renderers Only) "Booru" tags.
    - Preserve the user’s requested subject, composition, style, constraints, and exclusions.
    Expand only by adding compatible visual detail; never silently change the concept or introduce sensitive/sexual/violent content that the user did not request.

### Phase B: Submission & Approval
1.  **Submit Request:** Call `submit_render_request`.
2.  **Handle Approval:**
    - If the tool returns a `request_id` and a message about approval, **STOP**. Otherwise, proceed to sub-step 3.
        - Inform the user: "I've submitted the request. Please approve it in Spyglass or via the Discord 'Vector' bot."
        - **Wait** for the user to give the "go ahead" before proceeding with calling the `check_approval_status(request_id)` tool to re-check the status.
    - If the tool indicates a rejection, let the user know that you see the request was rejected, and ask if they would like any changes made, or if you'd like them to try the request again.
        - The user may have rejected it due to changing their mind on the idea completely, or saw a small tweak they want before committing to the render.
        - If a rejection indication comes directly after the `submit_render_request` tool call, that generally means *they* rejected it rather than a full auto-reject-upon-timeout since that requires
        5 minutes to pass (which is far more time than the `submit_render_request` tool waits for).
3.  **Wait for Completion:** Once approved, use the `job_id` with `wait_for_render`.

### Phase C: Delivery
1.  **Retrieve Result:** Once the job is complete, provide the `render_uri` to the user.
    - **If the request failed:** Do not attempt to automatically resubmit it. Check with the user first.
2.  **Contextualize:** Describe the result briefly and ask if it meets their expectations.

## 3. Troubleshooting & Edge Cases
- **Unknown Errors:** If a job fails with an "unknown" error, offer to try a different renderer (and await for the user to confirm). This is often a transient backend issue.
- **Timeouts:** If a render takes longer than the `wait_for_render` tool can "hold" for, you may re-initiate the tool, do not retry more than three times, however.
- **NSFW Metadata:** If the user has opted into adult metadata, you may see more explicit slugs in the `skill_list` and other surfaces. These may still appear even without being opted into adult metadata, however.

## 4. Prompt Hierarchy (Chain of Command)

To ensure the highest quality results, agents must follow this priority when constructing prompts:

### 1. The Law (Tool Constraints)
- **Source:** `submit_render_request` tool description.
- **Rule:** NEVER use buzzwords (e.g., 'photorealistic', '4k', 'hyperdetailed').
- **Action:** Always specify the physical medium (e.g., "Shot on 35mm film", "Octane render"). This is the final filter for every prompt.

### 2. The Specialist (Associated Skills)
- **Source:** `associated_skills` from `get_workflow_metadata`.
- **Rule:** If a workflow has an associated skill, that skill is the PRIMARY source of truth for prompt construction.
- **Action:** Prioritize the specific guidelines within that skill (e.g., specific tag styles or model-specific quirks).

### 3. The Generalist (Master Guide)
- **Source:** This guide.
- **Rule:** Fallback framework if no specific skill is associated.
- **Action:** Use the general expansion techniques below if no Specialist skill is found.

### 4. The User's Request ("Above all else")
The user's request, above all else, is the most important criteria to meet. It governs creative intent, unless it for some reason conflicts with the above constraints.

### General Expansion Cheat Sheet (Fallback Only)
- **Cinematic:** "Shot on 35mm film, shallow depth of field, natural morning backlight, volumetric lighting, moody and atmospheric."
- **Digital Art:** "Octane render, high-fidelity, ray-traced reflections, intricate textures."
- **Anime:** For "Realistic" style models/workflows: "Studio Ghibli style, hand-painted textures, vibrant colors." For Anime/Illustrative models/workflows, they usually accept "booru" style tags.
