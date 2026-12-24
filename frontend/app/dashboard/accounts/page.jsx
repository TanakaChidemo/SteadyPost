"use client";

import React from "react";
import { SocialAccountsManager } from "../../../components/SocialAccountsManager";
import { TelegramAlertsCard } from "../../../components/TelegramAlertsCard";

export default function AccountsPage() {
  return (
    <div className="space-y-4">
      <SocialAccountsManager />
      <TelegramAlertsCard />
    </div>
  );
}
