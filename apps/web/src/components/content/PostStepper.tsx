import { ChevronLeftIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { ButtonIcon, CloseButton } from "@huglead/ui";
import type { ComponentType, Ref } from "react";
import type { PostNeighbours } from "../../lib/content-posts";

interface StepButtonProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onStep: (postId: string) => void;
  postId: string | null;
  ref: Ref<HTMLButtonElement>;
}

interface PostStepperProps {
  neighbours: PostNeighbours;
  nextRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onStep: (postId: string) => void;
  previousRef: Ref<HTMLButtonElement>;
}

function StepButton({ icon: Icon, label, onStep, postId, ref }: Readonly<StepButtonProps>) {
  return (
    <ButtonIcon
      aria-label={label}
      className="size-10 lg:size-9"
      onClick={() => {
        if (postId !== null) {
          onStep(postId);
        }
      }}
      ref={ref}
      softDisabled={postId === null}
    >
      <Icon className="size-4" />
    </ButtonIcon>
  );
}

export function PostStepper({
  neighbours: { next, previous },
  nextRef,
  onClose,
  onStep,
  previousRef,
}: Readonly<PostStepperProps>) {
  return (
    <div className="flex lg:ml-1.5">
      <StepButton
        icon={ChevronLeftIcon}
        label="Previous post"
        onStep={onStep}
        postId={previous}
        ref={previousRef}
      />
      <StepButton
        icon={ChevronRightIcon}
        label="Next post"
        onStep={onStep}
        postId={next}
        ref={nextRef}
      />
      <CloseButton className="size-10 lg:size-9" onClick={onClose} />
    </div>
  );
}
