export const useConvexAuth = () => ({ isAuthenticated: true });
const check = async () => new URLSearchParams(location.search).get("role") === "admin";
export const useAction = () => check;
