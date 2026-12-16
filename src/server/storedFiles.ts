import { db } from "@/server/db";
import { removeUpload } from "@/server/uploads";

/**
 * Delete each of these files that nothing points at any more — no notice,
 * announcement or notification — from the database and the disk.
 */
export async function dropOrphanFiles(fileIds: string[]) {
  for (const fileId of fileIds) {
    const file = await db.storedFile.findUnique({
      where: { id: fileId },
      select: {
        path: true,
        _count: { select: { notices: true, announcements: true, notifications: true } },
      },
    });
    if (
      file &&
      file._count.notices === 0 &&
      file._count.announcements === 0 &&
      file._count.notifications === 0
    ) {
      await db.storedFile.delete({ where: { id: fileId } });
      await removeUpload(file.path);
    }
  }
}
