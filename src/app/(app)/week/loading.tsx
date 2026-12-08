import { PageLoading } from "@/components/PageLoading";

/** The jelly heap while the week plan loads — see `PageLoading`. */
export default function Loading() {
  return <PageLoading label="Fetching the week…" />;
}
