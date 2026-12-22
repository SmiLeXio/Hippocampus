import {
  User,
  HeartPulse,
  Users,
  GraduationCap,
  Home,
  Wallet,
  ReceiptText,
  TrendingUp,
  ShieldCheck,
  MonitorSmartphone,
  Sparkles,
  Lock,
  KeyRound,
  BellRing,
  Paperclip,
  Folder,
  type LucideIcon,
} from "lucide-react";

const MAP: Record<string, LucideIcon> = {
  user: User,
  heart: HeartPulse,
  users: Users,
  graduation: GraduationCap,
  home: Home,
  wallet: Wallet,
  receipt: ReceiptText,
  trending: TrendingUp,
  shield: ShieldCheck,
  monitor: MonitorSmartphone,
  sparkles: Sparkles,
  lock: Lock,
  key: KeyRound,
  bell: BellRing,
  paperclip: Paperclip,
  folder: Folder,
};

export function categoryIcon(name?: string): LucideIcon {
  return (name && MAP[name]) || Folder;
}
