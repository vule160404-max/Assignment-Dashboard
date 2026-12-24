import { doc, runTransaction } from "firebase/firestore";
import { db } from "../../../lib/firebase";
import { matchesSale, orderData, type Sale } from "./state";
import type { ClientRecord } from "../../../types/domain";
export async function recordSale(
  sale: Sale,
  paid: boolean,
  code: string,
  client?: ClientRecord,
) {
  const clientId = client?.id || "hq_walkin";
  const customer = doc(db, "clients", clientId),
    order = doc(db, "orders", "ord_" + code);
  const now = Date.now();
  // Rules use exists() on the client before the order transaction.
  if (!client)
    await runTransaction(db, async (tx) => {
      if (!(await tx.get(customer)).exists())
        tx.set(customer, {
          displayName: "Khách lẻ · Văn phòng",
          tier: "new",
          createdAt: new Date(now).toISOString(),
          updatedAt: new Date(now).toISOString(),
        });
    });
  await runTransaction(db, async (tx) => {
    const snapshot = await tx.get(order);
    if (snapshot.exists()) {
      const old = snapshot.data();
      if (!matchesSale(old, sale, paid, clientId)) throw Error("Conflict");
      return;
    }
    const current = await tx.get(customer);
    if (!current.exists()) throw Error("Missing customer");
    tx.set(
      order,
      orderData(sale, paid, code, clientId, current.data().displayName, now),
    );
  });
}
