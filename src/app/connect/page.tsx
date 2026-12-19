import { ConnectClient } from "@/components/ConnectClient";
import { getServerSession } from "@/lib/auth";
import { getFirebasePublicConfig, isDevMode } from "@/lib/config";

export const dynamic = "force-dynamic";

export default async function ConnectPage() {
  const user = await getServerSession();

  return (
    <ConnectClient
      key={user?.uid ?? "signed-out"}
      initialUser={user}
      devMode={isDevMode()}
      firebaseConfig={getFirebasePublicConfig()}
    />
  );
}
