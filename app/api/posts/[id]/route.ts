import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/session";
import { handleRouteError, json, HttpError } from "@/lib/errors";
import { assertSameOrigin, clientIp } from "@/lib/origin";
import { canHideContent, canSoftDeletePost } from "@/lib/rbac";
import { postInclude, serializePost } from "@/lib/posts";
import { writeAudit } from "@/lib/audit";
import { blockedIdsFor } from "@/lib/visibility";
import { mediaKind } from "@/lib/media";
import { publicUrlForKey } from "@/lib/storage";

const patchSchema = z.object({
  caption: z.string().min(1).max(4000).optional(),
  details: z
    .object({
      location: z.string().max(120).optional(),
      tags: z.array(z.string().max(32)).max(12).optional(),
      link: z
        .string()
        .max(240)
        .refine((v) => v === "" || v.startsWith("https://") || v.startsWith("http://"))
        .optional(),
      mood: z.string().max(40).optional(),
      category: z.string().max(40).optional(),
      contentWarning: z.string().max(120).optional(),
      allowComments: z.boolean().optional(),
      company: z.string().max(100).optional(),
      jobLocation: z.string().max(100).optional(),
      jobType: z.string().max(40).optional(),
      salary: z.string().max(60).optional(),
      applyUrl: z
        .string()
        .max(240)
        .refine((v) => v === "" || v.startsWith("https://") || v.startsWith("http://"))
        .optional(),
      occasion: z.string().trim().max(80).optional(),
      occasionDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .refine((value) => {
          const date = new Date(`${value}T00:00:00.000Z`);
          return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
        })
        .optional(),
    })
    .optional(),
  hide: z.boolean().optional(),
  uploadId: z.string().min(1).optional(),
  removeMedia: z.boolean().optional(),
}).refine((body) => !(body.uploadId && body.removeMedia), "Choose a replacement or remove the media, not both");

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const post = await prisma.post.findUnique({
      where: { id },
      include: postInclude(user.id),
    });
    if (!post || post.status === "DELETED") throw new HttpError(404, "Not found");
    if (post.status === "SCHEDULED" && post.authorId !== user.id) throw new HttpError(404, "Not found");
    const blocked = await blockedIdsFor(user.id);
    if (blocked.has(post.authorId) && user.id !== post.authorId) {
      throw new HttpError(404, "Not found");
    }
    if (post.status === "HIDDEN" && user.id !== post.authorId && !canHideContent(user)) {
      throw new HttpError(404, "Not found");
    }
    const trackView = new URL(req.url).searchParams.get("view") === "1";
    let views = post.views;
    if (trackView && post.authorId !== user.id) {
      const bumped = await prisma.post.update({
        where: { id },
        data: { views: { increment: 1 } },
        select: { views: true },
      });
      views = bumped.views;
    }
    return json(serializePost({ ...post, views }, user.id));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const post = await prisma.post.findUnique({ where: { id } });
    if (!post || post.status === "DELETED") throw new HttpError(404, "Not found");
    const body = patchSchema.parse(await req.json());

    if (body.hide !== undefined) {
      if (!canHideContent(user)) throw new HttpError(403, "Forbidden");
      const updated = await prisma.post.update({
        where: { id },
        data: { status: body.hide ? "HIDDEN" : "PUBLISHED" },
        include: postInclude(user.id),
      });
      await writeAudit({
        actorId: user.id,
        action: body.hide ? "HIDE_POST" : "UNHIDE_POST",
        entityType: "Post",
        entityId: id,
        ip: clientIp(req),
      });
      return json(serializePost(updated, user.id));
    }

    if (post.authorId !== user.id) throw new HttpError(403, "Forbidden");
    let mediaUpdate: {
      mediaKey?: string | null;
      mediaUrl?: string | null;
      mediaType?: "NONE" | "IMAGE" | "VIDEO" | "DOCUMENT";
      mimeType?: string | null;
      mediaSize?: number | null;
      fileName?: string | null;
    } = {};
    if (body.uploadId) {
      const upload = await prisma.upload.findUnique({ where: { id: body.uploadId } });
      if (!upload || upload.userId !== user.id || upload.status !== "VERIFIED") {
        throw new HttpError(400, "Replacement media is not verified");
      }
      const replacementType = mediaKind(upload.mimeType);
      if ((post.kind === "REEL" && replacementType !== "VIDEO") ||
        (post.kind === "PHOTO" && replacementType !== "IMAGE") ||
        (post.kind === "FILE" && replacementType !== "DOCUMENT")) {
        throw new HttpError(400, `This ${post.kind.toLowerCase()} requires compatible replacement media`);
      }
      mediaUpdate = {
        mediaKey: upload.key,
        mediaUrl: publicUrlForKey(upload.key),
        mediaType: replacementType,
        mimeType: upload.mimeType,
        mediaSize: upload.size,
        fileName: upload.fileName,
      };
    } else if (body.removeMedia) {
      mediaUpdate = { mediaKey: null, mediaUrl: null, mediaType: "NONE", mimeType: null, mediaSize: null, fileName: null };
    }
    const currentDetails = post.details && typeof post.details === "object" && !Array.isArray(post.details)
      ? post.details as Record<string, unknown>
      : {};
    const updated = await prisma.post.update({
      where: { id },
      data: {
        caption: body.caption,
        ...(body.details ? { details: { ...currentDetails, ...body.details } } : {}),
        editedAt: new Date(),
        ...mediaUpdate,
      },
      include: postInclude(user.id),
    });
    return json(serializePost(updated, user.id));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const post = await prisma.post.findUnique({ where: { id } });
    if (!post || post.status === "DELETED") throw new HttpError(404, "Not found");
    if (!canSoftDeletePost(user, post.authorId)) throw new HttpError(403, "Forbidden");
    await prisma.post.update({
      where: { id },
      data: { status: "DELETED", deletedAt: new Date() },
    });
    await writeAudit({
      actorId: user.id,
      action: "SOFT_DELETE_POST",
      entityType: "Post",
      entityId: id,
      ip: clientIp(req),
    });
    return json({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
