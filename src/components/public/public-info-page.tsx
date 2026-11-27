import Link from "next/link";
import { ProductBrand } from "@/components/shared/product-brand";

export function PublicInfoPage({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return <main className="public-info"><article><ProductBrand /><header><h1>{title}</h1><p>{intro}</p></header><div className="public-info-body">{children}</div><footer><Link href="/login">Sign in</Link><Link href="/support">Support</Link><Link href="/privacy">Privacy</Link></footer></article></main>;
}
