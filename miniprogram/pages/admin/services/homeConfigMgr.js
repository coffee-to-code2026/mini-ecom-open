import { demo, shop, imagePath, catalog } from '../../../services/platform';

export async function getHomeConfig() {
  if (demo) return (await demo.admin('HomeConfig', 'get')).config;
  const row = await (await shop()).home();
  return { ...catalog.home(row), _id: row.id };
}

export async function saveHomeConfig(config) {
  if (demo) return demo.admin('HomeConfig', 'save', config);
  const { searchPlaceholder, tabList, swiper } = config;
  return (await shop()).saveHome({
    searchPlaceholder,
    tabList,
    swiper: swiper.map((slide) => ({
      ...slide,
      image: imagePath(slide.image),
      poi: slide.linkType === 'poi' ? slide.poi : undefined,
    })),
  });
}
