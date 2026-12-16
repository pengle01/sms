"use server";

import { db } from "@/server/db";
import { redirect } from "next/navigation";
import { Gender } from "@/generated/prisma/enums";
import { isOfficeAdmin, isAdminStaff } from "@/lib/rbac";
import { getActiveAuth } from "@/server/authz";
import { writeAudit, requestMeta } from "@/server/audit";
import { registryChange, type StudentEditPortal } from "@/lib/studentEdit";

/** Save the student edit form — admin or office (secretary). */
export async function updateStudent(id: string, locale: string, portal: StudentEditPortal, formData: FormData) {
  const auth = await getActiveAuth();
  // Effective roles: extra SUPER_ADMIN grants count. The portal must be one the
  // caller can open, since the save redirects back into it.
  const allowed = portal === "admin" ? auth?.roles.some(isAdminStaff) : auth?.roles.some(isOfficeAdmin);
  if (!auth || !allowed) {
    throw new Error("Unauthorized");
  }

  const registryId    = (formData.get("studentId") as string).trim();
  const name          = (formData.get("name") as string).trim();
  const email         = (formData.get("email") as string).trim().toLowerCase();
  const groupId       = (formData.get("groupId") as string) || null;
  const gender        = (formData.get("gender") as string) || null;
  const address       = (formData.get("address") as string).trim() || null;
  const phone         = ((formData.get("phone") as string | null) ?? "").trim() || null;
  const isActive      = formData.get("isActive") === "true";

  // Registry number is the unique import key — guard against collisions.
  const current = await db.studentProfile.findUnique({ where: { id }, select: { studentId: true } });
  const registryNo = current ? registryChange(current.studentId, registryId) : null;
  if (registryId && current && registryId !== current.studentId) {
    const taken = await db.studentProfile.findUnique({ where: { studentId: registryId }, select: { id: true } });
    if (taken) throw new Error("Ο αριθμός μητρώου χρησιμοποιείται ήδη από άλλον/η μαθητή/τρια.");
  }

  await db.studentProfile.update({
    where: { id },
    data: {
      ...(registryId ? { studentId: registryId } : {}),
      gender:         (gender === "MALE" || gender === "FEMALE") ? (gender as Gender) : null,
      address:        address,
      phone,
      ...(groupId ? { group: { connect: { id: groupId } } } : { group: { disconnect: true } }),
      user: {
        update: {
          name,
          email,
          isActive,
        },
      },
    },
  });

  // Parents / guardians (imported). Update each linked profile that was edited.
  for (const role of ["FATHER", "MOTHER", "GUARDIAN"]) {
    const pid = (formData.get(`parent_${role}_id`) as string) || "";
    if (!pid) continue;
    const pName  = ((formData.get(`parent_${role}_name`)  as string) ?? "").trim();
    const pPhone = ((formData.get(`parent_${role}_phone`) as string) ?? "").trim();
    const pEmail = ((formData.get(`parent_${role}_email`) as string) ?? "").trim().toLowerCase();

    const parent = await db.parentProfile.findUnique({ where: { id: pid }, select: { userId: true } });
    if (!parent) continue;

    // Email change: never collide with another user's email.
    let emailUpdate: { email: string } | undefined;
    if (pEmail) {
      const other = await db.user.findUnique({ where: { email: pEmail }, select: { id: true } });
      if (other && other.id !== parent.userId) {
        throw new Error(`Το email ${pEmail} χρησιμοποιείται ήδη από άλλον λογαριασμό.`);
      }
      emailUpdate = { email: pEmail };
    }

    await db.parentProfile.update({
      where: { id: pid },
      data: {
        phone: pPhone || null,
        user: { update: { ...(pName ? { name: pName } : {}), ...(emailUpdate ?? {}) } },
      },
    });

    // Keep the student's SMS recipients in sync with the parent's phone.
    if (pPhone) {
      await db.smsContact.updateMany({ where: { studentId: id, parentProfileId: pid }, data: { phone: pPhone } });
    }
  }

  const meta = await requestMeta();
  await writeAudit({
    userId: auth.userId,
    action: "student.update",
    resource: "StudentProfile",
    resourceId: id,
    details: {
      fields: ["registryId", "name", "email", "group", "gender", "address", "phone", "isActive", "parents"],
      portal,
      ...(registryNo ? { registryNo } : {}),
    },
    ...meta,
  });

  redirect(`/${locale}/${portal}/students/${id}`);
}
