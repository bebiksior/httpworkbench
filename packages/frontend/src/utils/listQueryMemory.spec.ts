import { describe, expect, test } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import { createListQueryMemory } from "./listQueryMemory";

const component = { render: () => null };

const createTestRouter = async (memory = createListQueryMemory()) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/",
        name: "home",
        component,
        meta: { remembersQuery: true },
      },
      {
        path: "/mail",
        name: "mailboxes",
        component,
        meta: { remembersQuery: true },
      },
      { path: "/instances/:id", name: "instanceDetail", component },
    ],
  });
  router.beforeEach((to, from) => memory.restore(to, from));
  router.afterEach((to, _from, failure) => {
    if (failure === undefined) memory.remember(to);
  });
  await router.push("/");
  return router;
};

describe("list query memory", () => {
  test("returns to the page the list was left on", async () => {
    const router = await createTestRouter();
    await router.push("/?page=3");
    await router.push("/instances/abc");
    await router.push({ name: "home" });
    expect(router.currentRoute.value.fullPath).toBe("/?page=3");
  });

  test("goes to the first page when already on the list", async () => {
    const router = await createTestRouter();
    await router.push("/?page=3");
    await router.push({ name: "home" });
    expect(router.currentRoute.value.fullPath).toBe("/");

    await router.push("/instances/abc");
    await router.push("/");
    expect(router.currentRoute.value.fullPath).toBe("/");
  });

  test("keeps an explicit query over the remembered one", async () => {
    const router = await createTestRouter();
    await router.push("/?page=3");
    await router.push("/instances/abc");
    await router.push("/?page=2");
    expect(router.currentRoute.value.fullPath).toBe("/?page=2");
  });

  test("remembers each list separately", async () => {
    const router = await createTestRouter();
    await router.push("/?page=3");
    await router.push("/mail");
    expect(router.currentRoute.value.fullPath).toBe("/mail");
    await router.push("/mail?page=2");
    await router.push("/");
    expect(router.currentRoute.value.fullPath).toBe("/?page=3");
    await router.push("/mail");
    expect(router.currentRoute.value.fullPath).toBe("/mail?page=2");
  });

  test("leaves other routes alone", async () => {
    const router = await createTestRouter();
    await router.push("/instances/abc?view=split");
    await router.push("/");
    await router.push("/instances/abc");
    expect(router.currentRoute.value.fullPath).toBe("/instances/abc");
  });

  test("forgets every list once cleared", async () => {
    const memory = createListQueryMemory();
    const router = await createTestRouter(memory);
    await router.push("/?page=3");
    await router.push("/mail?page=2");
    await router.push("/instances/abc");

    memory.clear();

    await router.push({ name: "home" });
    expect(router.currentRoute.value.fullPath).toBe("/");
    await router.push({ name: "mailboxes" });
    expect(router.currentRoute.value.fullPath).toBe("/mail");
  });
});
