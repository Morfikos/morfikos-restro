import { Icon } from "@morfikos/design-system";
import { Link } from "react-router";
import { useTrial } from "./api";
import { dayLabel } from "./format";
import "./onboarding.css";

/**
 * The "Free trial · N days left" box at the bottom of the sidebar (design
 * board 01). Opens Plan & billing. Hidden once a plan is active.
 */
export const TrialCard = ({ isOwner }: { isOwner: boolean }) => {
    const { data: trial } = useTrial();

    if (!trial || trial.status === "active") return null;

    const { ended, daysLeft } = trial;
    const last = !ended && daysLeft === 1;
    const soon = daysLeft > 1 && daysLeft <= 3;
    const tone = ended || last ? "bad" : soon ? "warn" : "";
    const big = ended ? "Trial ended" : last ? "Last day today" : `${daysLeft} days left`;
    const end = ended ? `Ended ${dayLabel(trial.trialEndsAt)} · billing works till ${dayLabel(trial.graceEndsAt)}` : last ? "Ends tonight at 11:59 pm" : `Ends ${dayLabel(trial.trialEndsAt)} at 11:59 pm`;
    const cta = !isOwner
        ? "The owner manages the plan"
        : trial.status === "scheduled" && trial.plan && trial.planStartsAt
          ? `${trial.plan} starts ${dayLabel(trial.planStartsAt)}`
          : ended
            ? "Pick a plan to switch back on"
            : "Choose a plan";

    return (
        <Link to="/settings/plan" className={`nv-trial ${tone}`} aria-label={`Free trial: ${big}. ${end}. Open plans.`}>
            <span className="nv-trial-top">
                <span className="nv-trial-pill">Free trial</span>
                <span className="rds-t-caption tnum" style={{ color: "inherit", opacity: 0.85 }}>
                    {ended ? `${trial.totalDays} of ${trial.totalDays}` : `Day ${trial.day} of ${trial.totalDays}`}
                </span>
            </span>
            <span className="nv-trial-big tnum">{big}</span>
            <span className="nv-trial-bar" aria-hidden="true">
                <span style={{ width: `${Math.round(((ended ? 0 : daysLeft) / trial.totalDays) * 100)}%` }} />
            </span>
            <span className="rds-t-caption" style={{ color: "inherit" }}>
                {end}
            </span>
            <span className="nv-trial-cta">
                {cta}
                <Icon name="arrow-right" size={14} />
            </span>
        </Link>
    );
};
