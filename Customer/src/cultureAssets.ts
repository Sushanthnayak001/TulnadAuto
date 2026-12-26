import yakshaganaImg from "./assets/culture/yakshagana.webp";
import kambalaImg from "./assets/culture/kambala.webp";
import daivaAradhaneImg from "./assets/culture/daiva-aradhane.webp";
// Traditional Guttu Mane photo by Vaishnu Pilar, CC BY-SA 4.0 (Wikimedia Commons: File:Guttu_Mane_and_Nature.jpg)
import guttuManeImg from "./assets/culture/guttu-mane-traditional.webp";
import mangaluruLighthouseImg from "./assets/culture/mangaluru-lighthouse.webp";
import udupiKrishnaTempleImg from "./assets/culture/udupi-krishna-temple.webp";
import panamburBeachImg from "./assets/culture/panambur-beach.webp";
import coastalFishingImg from "./assets/culture/coastal-fishing.webp";
import tulunadCuisineImg from "./assets/culture/tulunad-cuisine.webp";
import coconutGrovesImg from "./assets/culture/coconut-groves.webp";

export const cultureAssets = {
  yakshagana: {
    src: yakshaganaImg,
    title: "Yakshagana",
    subtitle: "The Folk Art of Tulunad",
  },
  kambala: {
    src: kambalaImg,
    title: "Kambala",
    subtitle: "The Pride of Tulunad",
  },
  daivaAradhane: {
    src: daivaAradhaneImg,
    title: "Daiva Aradhane",
    subtitle: "The Spirit of Tulunad",
  },
  guttuMane: {
    src: guttuManeImg,
    title: "Guttu Mane",
    subtitle: "Traditional Homes of Tulunad",
  },
  mangaluruLighthouse: {
    src: mangaluruLighthouseImg,
    title: "Mangaluru Lighthouse",
    subtitle: "The Coastal Icon",
  },
  udupiKrishnaTemple: {
    src: udupiKrishnaTempleImg,
    title: "Udupi Krishna Temple",
    subtitle: "A Sacred Heritage",
  },
  panamburBeach: {
    src: panamburBeachImg,
    title: "Panambur Beach",
    subtitle: "The Coastal Beauty",
  },
  coastalFishing: {
    src: coastalFishingImg,
    title: "Coastal Life",
    subtitle: "The Soul of Tulunad",
  },
  tulunadCuisine: {
    src: tulunadCuisineImg,
    title: "Tulunad Cuisine",
    subtitle: "A Burst of Coastal Flavours",
  },
  coconutGroves: {
    src: coconutGrovesImg,
    title: "Arecanut & Coconut Groves",
    subtitle: "The Green Wealth of Tulunad",
  },
} as const;
