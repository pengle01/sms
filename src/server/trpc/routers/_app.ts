import { createTRPCRouter } from "../init";
import { attendanceRouter } from "./attendance";
import { referralsRouter } from "./referrals";
import { notificationsRouter } from "./notifications";
import { gradesRouter } from "./grades";
import { noticesRouter } from "./notices";
import { settingsRouter } from "./settings";
import { parentsRouter } from "./students";
import { groupsRouter } from "./groups";
import { preferencesRouter } from "./preferences";
import { accessCodesRouter } from "./accessCodes";
import { toiletRouter } from "./toilet";
import { messagesRouter } from "./messages";
import { staffChatRouter } from "./staffChat";
import { specialEdRouter } from "./specialEd";
import { smsRouter } from "./sms";
import { profileRouter } from "./profile";

export const appRouter = createTRPCRouter({
  attendance: attendanceRouter,
  referrals: referralsRouter,
  notifications: notificationsRouter,
  grades: gradesRouter,
  notices: noticesRouter,
  settings: settingsRouter,
  parents: parentsRouter,
  groups: groupsRouter,
  preferences: preferencesRouter,
  accessCodes: accessCodesRouter,
  toilet: toiletRouter,
  messages: messagesRouter,
  staffChat: staffChatRouter,
  specialEd: specialEdRouter,
  sms: smsRouter,
  profile: profileRouter,
});

export type AppRouter = typeof appRouter;
