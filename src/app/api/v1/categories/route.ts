import { collectionRoutes } from "@/lib/api/master-data-routes";
import { categoryResource } from "@/lib/services/master-data";

export const { GET, POST } = collectionRoutes(categoryResource);
