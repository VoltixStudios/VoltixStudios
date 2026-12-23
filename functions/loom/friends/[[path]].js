// The Pages Function for /loom/friends/* on the studio's site: copied to functions/loom/friends/[[path]].js there, and
// server/friends.js to functions/_loom/friends.js.
import { serve } from '../../_loom/friends.js';
export const onRequest = ctx => serve(ctx.request, ctx.env);
