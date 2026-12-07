<script>
  import PortfolioGrid from '../../components/PortfolioPage/PortfolioGrid.svelte';
  import ShopbopLogo from '$lib/assets/logos/Shopbop.webp';
  import PnLogo from '$lib/assets/logos/Perlin_Noise.webp';
  import AmazonLogo from '$lib/assets/logos/Amazon.webp';

  const portfolioProjects = [
    {
      title: "Shopbop",
      description: "An Amazon subsidiary focused on luxury fashion e-commerce",
      imageUrl: ShopbopLogo,
      linkUrl: "/portfolio/projects/shopbop/",
    },
    {
      title: "Amazon",
      description: "Search, Ads, and FinTech",
      imageUrl: AmazonLogo,
      linkUrl: "/portfolio/projects/amazon/",
    },
    {
      title: "perlin noise",
      description: "Rare, archival menswear",
      imageUrl: PnLogo,
      linkUrl: "/portfolio/projects/perlin-noise/",
    },
  ];
</script>

<PortfolioGrid projects={portfolioProjects} atf={true} />
