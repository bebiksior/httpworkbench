import { GUEST_OWNER_ID, type Instance, type User } from "shared";

export const canReadInstance = ({
  instance,
  user,
}: {
  instance: Pick<Instance, "ownerId" | "public">;
  user: User | undefined;
}) => {
  if (instance.ownerId === GUEST_OWNER_ID) {
    return false;
  }

  if (user?.id === instance.ownerId) {
    return true;
  }

  return instance.public;
};

export type LogStreamViewer =
  | { kind: "guest"; instanceCreatedAt: number }
  | { kind: "account"; user: User | undefined; mayStreamPrivate: boolean };

export const canStreamInstance = (
  instance: Pick<Instance, "ownerId" | "public" | "createdAt">,
  viewer: LogStreamViewer,
) => {
  if (viewer.kind === "guest") {
    return (
      instance.ownerId === GUEST_OWNER_ID &&
      instance.createdAt === viewer.instanceCreatedAt
    );
  }
  return (
    canReadInstance({ instance, user: viewer.user }) &&
    (viewer.mayStreamPrivate || instance.public)
  );
};
