/** USDC ($, green) and EURC (€, silver) coins, one picture recoloured to the app's green. */
export function CoinScene({ className = "" }: { className?: string }) {
  return (
    <div className={`coin-scene ${className}`} aria-hidden="true">
      <div className="glow" />
      <img src="/coins.webp" alt="" width={1069} height={607} />
    </div>
  );
}
