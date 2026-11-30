import { Button } from "@/components/ui/Button";

export const metadata = {
  title: "Not found",
};

export default function NotFound() {
  return (
    <div className="grid min-h-[calc(100svh-3.5rem)] place-items-center px-4">
      <div>
        <h1 className="font-sans text-3xl font-semibold tracking-tight text-forest">
          404: Page not found
        </h1>
        <p className="mt-2 max-w-sm text-sm leading-6 text-muted">
          That page isn’t here. Head home to keep browsing or listing.
        </p>
        <div className="mt-8">
          <Button href="/" variant="lime">
            Back to home
          </Button>
        </div>
      </div>
    </div>
  );
}
